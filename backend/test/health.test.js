import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { Infrastructure } from '../dist/infrastructure.js';

describe('Health endpoints', () => {
  let app;
  let readiness;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgres://test@127.0.0.1/test';
    process.env.REDIS_URL = 'redis://127.0.0.1';
    jest.spyOn(Infrastructure.prototype, 'onModuleInit').mockImplementation(() => {});
    readiness = jest.spyOn(Infrastructure.prototype, 'readiness');
    app = await createApp();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  it('reports liveness without querying dependencies', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200, { status: 'ok' });
    expect(readiness).not.toHaveBeenCalled();
  });

  it('reports readiness when both dependencies respond', async () => {
    readiness.mockResolvedValue({ postgres: true, redis: true });
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200, { status: 'ok' });
  });

  it.each([
    { postgres: false, redis: true },
    { postgres: true, redis: false },
  ])('reports unavailable readiness when a dependency fails (%j)', async (dependencies) => {
    readiness.mockResolvedValue(dependencies);
    const { body, headers } = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(body).toMatchObject({
      status: 'unavailable', code: 'DEPENDENCY_UNAVAILABLE', statusCode: 503, requestId: headers['x-request-id'],
    });
  });

  it('assigns fresh references and never echoes input in errors', async () => {
    const api = request(app.getHttpServer());
    const path = '/api/v1/auth/customer/login';
    const form = { email: 'synthetic@example.test', password: 'private-text', otp: '123456' };
    const requests = [
      api.post(path).send({ ...form, role: 'admin' }).expect(400),
      api.post(path).send({ ...form, password: 'private-text\0' }).expect(400),
      api.post(path).type('json').send('{"private-text":').expect(400),
      api.post(path).type('text').send('private-text').expect(415),
      api.post(path).send({ ...form, password: 'private-text'.repeat(3000) }).expect(413),
      api.get('/api/v2/private-text').expect(404),
      api.get('/api/v1/health/live?unknown=private-text').expect(400),
      api.get('/api/v1/health/live?q=' + 'x'.repeat(2050)).expect(414),
      api.get('/api/v1/backoffice/access/grants?after=x&after=y').expect(400),
      api.get('/api/v1/auth/staff/me').expect(401),
    ];
    const ids = new Set();
    for (const call of requests) {
      const { body, headers, text, status } = await call.set('X-Request-Id', 'private-text');
      expect(body).toEqual({
        code: expect.any(String), message: expect.any(String), statusCode: status, requestId: headers['x-request-id'],
      });
      expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/);
      expect(text).not.toContain('private-text');
      expect(headers['cache-control']).toBe('no-store');
      ids.add(body.requestId);
    }
    expect(ids.size).toBe(requests.length);
  });

  it('throttles excessive calls from one IP separately from health probes', async () => {
    const previous = process.env.API_IP_PER_MINUTE;
    process.env.API_IP_PER_MINUTE = '2';
    const limited = await createApp();
    try {
      await limited.init();
      const api = request(limited.getHttpServer());
      await api.get('/api/v1/auth/staff/me').expect(401);
      await api.get('/api/v1/auth/staff/me').expect(401);
      const res = await api.get('/api/v1/auth/staff/me').set('X-Forwarded-For', '192.0.2.1').expect(429);
      expect(res.headers['retry-after']).toMatch(/^\d+$/);
      expect(res.body.code).toBe('RATE_LIMITED');
      await api.get('/api/v1/health/live').expect(200);
    } finally {
      await limited.close();
      if (previous === undefined) delete process.env.API_IP_PER_MINUTE;
      else process.env.API_IP_PER_MINUTE = previous;
    }
  });

  it('logs duration and safe router templates without copying credentials or paths', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const api = request(app.getHttpServer());
    const res = await api.get('/api/v1/customer/clients/private-marker')
      .set('Authorization', 'Bearer private-marker').expect(401);
    const unsupported = await api.get('/api/v2/private-marker?password=private-marker').expect(404);
    expect(unsupported.body.code).toBe('UNSUPPORTED_VERSION');
    const entry = warn.mock.calls.find(([item]) => item.requestId === res.headers['x-request-id'])?.[0];
    expect(entry).toMatchObject({
      status: 401, route: '/api/v1/customer/clients/:clientId', method: 'GET', durationMs: expect.any(Number),
      outcome: 'UNAUTHORIZED',
    });
    expect(JSON.stringify([...warn.mock.calls,...log.mock.calls])).not.toContain('private-marker');
  });

  it('masks internal dependency details on unexpected errors', async () => {
    readiness.mockRejectedValue(new Error('sensitive details'));
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.text).not.toContain('sensitive details');
  });

  it('exposes the versioned OpenAPI contract in test', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
    expect(body.paths).toHaveProperty(['/api/v1/health/ready', 'get', 'responses', '503']);
    for (const [path, methods] of Object.entries(body.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        expect(path.startsWith('/api/v1/')).toBe(true);
        const success = Object.entries(operation.responses).find(([code]) => code.startsWith('2'));
        expect(success).toBeDefined();
        expect(success[1].headers).toHaveProperty('X-Request-Id');
        if (success[0] !== '204') {
          const format = path.endsWith('/download') ? 'application/octet-stream' : 'application/json';
          expect(success[1].content[format].schema).toBeDefined();
          if (format === 'application/octet-stream') expect(success[1].content[format].schema.format).toBe('binary');
        }
        expect(operation.responses['400'].content['application/json'].schema.$ref).toBe('#/components/schemas/ApiError');
        if (!path.endsWith('/login') && !path.includes('/health/')) expect(operation.security).toEqual([{ bearer: [] }]);
        for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
          expect(operation.parameters).toContainEqual(expect.objectContaining({ name, in: 'path', required: true }));
        }
      }
    }
    expect(body.components.securitySchemes.bearer).toMatchObject({ type: 'http', scheme: 'bearer' });
  });

  it('serves Swagger UI and its local assets without upgrading HTTP on the docs route', async () => {
    const api = request(app.getHttpServer());
    const page = await api.get('/api/v1/docs').expect(200).expect('Content-Type', /html/);
    expect(page.text).toContain('Finrobis API — Swagger UI');
    expect(page.text).toContain('swagger-ui-bundle.js');
    expect(page.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');

    const script = await api.get('/api/v1/docs/swagger-ui-init.js').expect(200);
    expect(script.text).toContain('"persistAuthorization": false');
    expect(script.text).toContain('/api/v1/auth/{audience}/login');
    await api.get('/api/v1/docs/swagger-ui-bundle.js').expect(200);
    await api.get('/api/v1/docs/swagger-ui.css').expect(200).expect('Content-Type', /css/);
  });

  it('keeps Swagger UI and its OpenAPI document disabled in production', async () => {
    const previousKey = process.env.AUTH_TOTP_KEY;
    process.env.NODE_ENV = 'production';
    process.env.AUTH_TOTP_KEY = Buffer.alloc(32, 1).toString('base64url');

    let production;
    try {
      production = await createApp();
      await production.init();
      const api = request(production.getHttpServer());
      await api.get('/api/v1/docs').expect(404);
      await api.get('/api/v1/docs/swagger-ui-init.js').expect(404);
      await api.get('/api/v1/openapi.json').expect(404);
      await api.get('/api/v1/health/live').expect(200);
    } finally {
      await production?.close();
      process.env.NODE_ENV = 'test';
      if (previousKey === undefined) delete process.env.AUTH_TOTP_KEY;
      else process.env.AUTH_TOTP_KEY = previousKey;
    }
  });
});
