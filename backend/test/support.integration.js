import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomBytes, randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { AuthService } from '../dist/auth/auth.service.js';
import { digestToken } from '../dist/auth/crypto.js';
import { ClientIdentityService } from '../dist/client-identity/client-identity.service.js';
import { POSTGRES_POOL, REDIS_CLIENT } from '../dist/infrastructure.js';
import { OperationsService } from '../dist/operations/operations.service.js';

const fixture = randomUUID();
const users = [];
const clients = [];
let app;
let postgres;
let identity;

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a migrated test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.REDIS_URL = process.env.TEST_SUPPORT_REDIS_URL ?? 'redis://127.0.0.1:6380/12';
  process.env.NODE_ENV = 'test';
  process.env.AUTH_TOTP_KEY = randomBytes(32).toString('base64url');
  app = await createApp();
  await app.init();
  postgres = app.get(POSTGRES_POOL);
  identity = app.get(ClientIdentityService);
  await postgres.query('SELECT id FROM support.tickets LIMIT 0');
});

afterAll(async () => {
  try {
    if (postgres && clients.length) {
      const ids = users.map(({ id }) => id);
      await postgres.query('DELETE FROM support.activity WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM support.tickets WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM operations.customer_operations WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM auth.staff_profile_grants WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM auth.security_events WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM auth.credentials WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM client_identity.memberships WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM client_identity.clients WHERE id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM client_identity.users WHERE id = ANY($1::uuid[])', [ids]);
      await app.get(REDIS_CLIENT).del(
        ...users.map(({ audience, id }) => `auth:login:account:${audience}:${id}`),
        `auth:login:ip:${digestToken('::ffff:127.0.0.1')}`,
        `auth:login:ip:${digestToken('127.0.0.1')}`,
      );
    }
  } finally {
    await app?.close();
  }
});

async function client() {
  const row = await identity.createClient('business', 'Synthetic support client');
  clients.push(row.id);
  return row.id;
}

async function login(audience, clientId, profileCode) {
  const email = `support-${users.length}-${fixture}@example.test`;
  const { id } = await identity.createUser('Synthetic support actor', email);
  users.push({ id, audience });
  const totp = new TOTP({ secret: new Secret({ size: 20 }) });
  const password = 'Synthetic-Support-Password-42';
  const now = new Date();
  await app.get(AuthService).setCredentials(id, audience, password, totp.secret.base32,
    audience === 'customer' ? { emailAt: now, phoneAt: now } : undefined);
  const membership = audience === 'customer' ? await identity.addMembership(clientId, id) : null;
  if (profileCode) {
    await postgres.query(
      `INSERT INTO auth.staff_profile_grants (user_id, profile_code, client_id, grant_reason, grant_reference)
       VALUES ($1, $2, $3, 'Integration fixture', 'test-support')`,
      [id, profileCode, clientId],
    );
  }
  const { body: { token } } = await request(app.getHttpServer()).post(`/api/v1/auth/${audience}/login`)
    .send({ email, password, otp: totp.generate() }).expect(200);
  return {
    membership,
    get: (url) => request(app.getHttpServer()).get(url).auth(token, { type: 'bearer' }),
    post: (url, body, key = randomUUID()) =>
      request(app.getHttpServer()).post(url).auth(token, { type: 'bearer' }).set('Idempotency-Key', key).send(body),
  };
}

function path(audience, clientId) {
  return `/api/v1/support/${audience}/clients/${clientId}/tickets`;
}

it('deduplicates concurrent creation and retries, then denies access when membership ends', async () => {
  const id = await client();
  const otherId = await client();
  const customer = await login('customer', id);
  const input = { category: 'account', subject: 'Access question', message: 'Original request' };
  const key = randomUUID();
  await customer.post(path('customer', id), { ...input, message: 'Invalid\0text' }).expect(400);
  const [first, second] = await Promise.all([
    customer.post(path('customer', id), input, key).expect(201),
    customer.post(path('customer', id.toUpperCase()), input, key).expect(201),
  ]);
  expect(first.body).toEqual(second.body);
  await customer.post(path('customer', id), { ...input, message: 'Changed request' }, key).expect(409);

  const url = `${path('customer', id)}/${first.body.ticketId}`;
  const { body: { activity } } = await customer.get(url).expect(200);
  expect(activity).toMatchObject([{ body: 'Original request', kind: 'created' }]);
  await customer.get(`${path('customer', otherId)}/${first.body.ticketId}`).expect(403);
  await identity.endMembership(id, customer.membership.id);
  await customer.get(url).expect(403);
  await customer.post(path('customer', id), input, key).expect(403);
}, 15_000);

it('scopes the shared queue and keeps internal notes out of the customer and other staff views', async () => {
  const id = await client();
  const customer = await login('customer', id);
  const support = await login('staff', id, 'customer_support.standard');
  const operations = await login('staff', id, 'operations.standard');
  const customerPath = path('customer', id);
  const staffPath = path('staff', id);
  const { body: { ticketId } } = await customer.post(customerPath, {
    category: 'payments', subject: 'Payment question', message: 'Can you check a transfer?',
  }).expect(201);

  const staffTicket = `${staffPath}/${ticketId}`;
  const customerTicket = `${customerPath}/${ticketId}`;
  const queue = '/api/v1/support/staff/queues/operations/tickets';
  await operations.get(staffTicket).expect(404);
  await support.get(queue).expect(403);
  await support.post(`${staffTicket}/escalate`, { queue: 'operations', reason: 'Needs Operations', version: 1 }).expect(201);
  await support.post(`${staffTicket}/status`, { status: 'resolved', reason: 'Stale action', version: 1 }).expect(409);
  await operations.get(queue).query({ status: 'escalated' }).expect(200).expect(({ body }) => {
    expect(body.tickets).toMatchObject([{ id: ticketId }]);
  });

  const before = await customer.get(customerTicket).expect(200);
  await operations.post(`${staffTicket}/note`, { message: 'Operations work item' }).expect(201);
  const after = await customer.get(customerTicket).expect(200);
  expect(after.body).toEqual(before.body);
  await support.get(staffTicket).expect(200).expect(({ body }) => {
    expect(body.activity.some(({ kind }) => kind === 'note')).toBe(false);
  });
  await operations.get(staffTicket).expect(200).expect(({ body }) => {
    expect(body.activity).toEqual(expect.arrayContaining([expect.objectContaining({ noteQueue: 'operations', body: 'Operations work item' })]));
  });
  await customer.post(`${customerTicket}/note`, { message: 'Unauthorized note' }).expect(403);

  await operations.post(`${staffTicket}/reply`, { message: 'Please clarify the date.' }).expect(201);
  await operations.post(`${staffTicket}/status`, { status: 'awaiting_customer', reason: 'Waiting for date', version: 2 }).expect(201);
  const key = randomUUID();
  const answer = { message: 'The transfer was yesterday.' };
  const first = await customer.post(`${customerTicket}/reply`, answer, key).expect(201);
  const retry = await customer.post(`${customerTicket}/reply`, answer, key).expect(201);
  expect(first.body).toEqual(retry.body);
  await customer.get(customerTicket).expect(200).expect(({ body }) => {
    expect(body.ticket.status).toBe('awaiting_staff');
    expect(body.ticket).not.toHaveProperty('queue');
    expect(body.activity.map(({ body: message }) => message)).toEqual([
      'Can you check a transfer?', 'Please clarify the date.', 'The transfer was yesterday.',
    ]);
  });
}, 15_000);

it('links only a registered operation in the same client and keeps its reference permission-scoped', async () => {
  const id = await client();
  const other = await client();
  const customer = await login('customer', id);
  const support = await login('staff', id, 'customer_support.standard');
  const compliance = await login('staff', id, 'compliance.standard');
  const operations = app.get(OperationsService);
  const owned = { id: randomUUID(), clientId: id, kind: 'fiat_withdrawal' };
  const alternative = { id: randomUUID(), clientId: id, kind: 'fiat_deposit' };
  const foreign = { id: randomUUID(), clientId: other, kind: 'fiat_withdrawal' };
  const registered = await operations.register(owned);
  await expect(operations.register(owned)).resolves.toEqual(registered);
  await expect(operations.register({ ...owned, clientId: other })).rejects.toMatchObject({ status: 409 });
  await expect(operations.register({ ...owned, kind: 'conversion' })).rejects.toMatchObject({ status: 409 });
  await operations.register(alternative);
  await operations.register(foreign);

  const input = { category: 'payments', subject: 'Payment question', message: 'Can you check a transfer?' };
  const customerPath = path('customer', id);
  await customer.post(customerPath, { ...input, operationId: foreign.id }).expect(404);
  await customer.post(customerPath, { ...input, operationId: randomUUID() }).expect(404);
  await customer.post(customerPath, { ...input, operationId: 'invalid' }).expect(400);
  const { body: direct } = await customer.post(customerPath, { ...input, operationId: owned.id }).expect(201);
  await customer.get(`${customerPath}/${direct.ticketId}`).expect(200).expect(({ body }) => {
    expect(body.ticket.operation).toEqual({ id: owned.id, kind: owned.kind, recordedAt: registered.recordedAt.toISOString() });
  });

  const { body: { ticketId } } = await customer.post(customerPath, input).expect(201);
  const customerTicket = `${customerPath}/${ticketId}`;
  const staffTicket = `${path('staff', id)}/${ticketId}`;
  await customer.post(`${customerTicket}/link-operation`, { operationId: foreign.id }).expect(404);
  const key = randomUUID();
  const linked = await customer.post(`${customerTicket}/link-operation`, { operationId: owned.id }, key).expect(201);
  const replay = await customer.post(`${customerTicket}/link-operation`, { operationId: owned.id.toUpperCase() }, key).expect(201);
  expect(linked.body).toEqual(replay.body);
  await customer.post(`${customerTicket}/link-operation`, { operationId: alternative.id }).expect(409);
  await expect(postgres.query(
    'UPDATE support.tickets SET operation_id = $1 WHERE id = $2', [foreign.id, ticketId],
  )).rejects.toMatchObject({ code: '23503', constraint: 'support_ticket_operation_client_fk' });

  await support.get(staffTicket).expect(200).expect(({ body }) => {
    expect(body.ticket.operation).toMatchObject({ id: owned.id });
    expect(body.activity.filter(({ kind }) => kind === 'operation_linked')).toHaveLength(1);
  });
  await support.post(`${staffTicket}/escalate`, { queue: 'compliance', reason: 'Requires review', version: 2 }).expect(201);
  await compliance.get(staffTicket).expect(200).expect(({ body }) => {
    expect(body.ticket).not.toHaveProperty('operation');
    expect(body.ticket).not.toHaveProperty('operationId');
    expect(body.activity.some(({ kind }) => kind === 'operation_linked')).toBe(false);
  });
  await compliance.post(`${staffTicket}/link-operation`, { operationId: owned.id }).expect(403);
  await customer.get(customerTicket).expect(200).expect(({ body }) => {
    expect(body.ticket.operation).toMatchObject({ id: owned.id });
  });
}, 15_000);
