import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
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
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503, {
      status: 'unavailable',
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it('exposes the versioned OpenAPI contract in test', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
    expect(body.paths).toHaveProperty(['/api/v1/health/ready', 'get', 'responses', '503']);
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
