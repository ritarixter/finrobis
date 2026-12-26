import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { Infrastructure } from '../dist/infrastructure.js';
import { problems } from './api-contract.js';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/api-v1.json', import.meta.url), 'utf8'));
const path = '/api/v1/backoffice/clients/{clientId}/audit';
let app, spec;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgres://test@127.0.0.1/test';
  process.env.REDIS_URL = 'redis://127.0.0.1';
  jest.spyOn(Infrastructure.prototype, 'onModuleInit').mockImplementation(() => {});
  app = await createApp();
  await app.init();
  spec = (await request(app.getHttpServer()).get('/api/v1/openapi.json').expect(200)).body;
});
afterAll(async () => {
  await app?.close();
  jest.restoreAllMocks();
});

it('keeps previously published calls compatible', () => {
  expect(problems(baseline, spec)).toEqual([]);
});

it('allows optional filters, reordered parameters and additional routes', () => {
  const copy = structuredClone(spec);
  const op = copy.paths[path].get;
  expect(op.parameters).toContainEqual(expect.objectContaining({
    name: 'actorId', required: false, schema: expect.objectContaining({ format: 'uuid' }),
  }));
  op.parameters.reverse().push({ in: 'query', name: 'extra', schema: { type: 'string' } });
  op.summary = 'Updated';
  copy.paths['/api/v1/example'] = { get: { responses: { 200: {} } } };
  expect(problems(baseline, copy)).toEqual([]);
});

it.each([
  ['removed route', (copy) => { delete copy.paths[path]; }],
  ['changed verb', (copy, op) => { copy.paths[path] = { post: op }; }],
  ['required input', (_, op) => { op.parameters.push({ in: 'query', name: 'extra', required: true }); }],
  ['optional to required', (_, op) => { op.parameters.find(p => p.name === 'after').required = true; }],
  ['changed input type', (_, op) => { op.parameters.find(p => p.name === 'after').schema.type = 'integer'; }],
  ['changed auth', (_, op) => { op.security = []; }],
  ['changed success', (_, op) => { op.responses = { 201: {} }; }],
])('flags %s on a copy of the published schema', (_, mutate) => {
  const copy = structuredClone(spec);
  mutate(copy, copy.paths[path].get);
  expect(problems(baseline, copy)).toEqual([expect.stringContaining('GET ' + path)]);
});
