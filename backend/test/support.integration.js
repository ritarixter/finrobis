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
      await postgres.query('DELETE FROM api.command_receipts WHERE actor_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM operations.internal_notes WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM retention.holds WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM support.activity WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM support.tickets WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM operations.customer_operations WHERE client_id = ANY($1::uuid[])', [clients]);
      await postgres.query('DELETE FROM auth.staff_profile_grants WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])', [ids]);
      await postgres.query('DELETE FROM notifications.inbox WHERE user_id = ANY($1::uuid[])', [ids]);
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
    id, membership,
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
  const lookupPath = path('customer', id).replace('/tickets','/receipt');
  const found = await customer.get(lookupPath).set('Idempotency-Key',key).expect(200);
  expect(found.body).toMatchObject({ ...first.body,result: 'recorded' });
  expect(found.text).not.toContain(input.message);
  await customer.get(lookupPath).query({ requestId: found.body.requestId }).expect(200,found.body);
  const { rows: [stored] } = await postgres.query('SELECT request_key,request_key_hash FROM support.activity WHERE id=$1',[first.body.activityId]);
  expect(stored.request_key).toBeNull();
  expect(stored.request_key_hash).toBe(digestToken(key));
  await customer.post(path('customer', id), { ...input, message: 'Changed request' }, key).expect(409);

  const url = `${path('customer', id)}/${first.body.ticketId}`;
  const { body: { activity } } = await customer.get(url).expect(200);
  expect(activity).toMatchObject([{ body: 'Original request', kind: 'created' }]);
  await customer.get(`${path('customer', otherId)}/${first.body.ticketId}`).expect(403);
  await identity.endMembership(id, customer.membership.id);
  await customer.get(url).expect(403);
  await customer.post(path('customer', id), input, key).expect(403);
  await customer.get(lookupPath).set('Idempotency-Key',key).expect(403);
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

it('keeps a single operation note private, versioned and separate from the ticket and operation', async () => {
  const id = await client();
  const other = await client();
  const customer = await login('customer', id);
  const support = await login('staff', id, 'customer_support.standard');
  const ops = await login('staff', id, 'operations.standard');
  const op = { id: randomUUID(), clientId: id, kind: 'conversion' };
  const operations = app.get(OperationsService);
  const original = await operations.register(op);
  const note = '/api/v1/backoffice/clients/' + id + '/operations/' + op.id + '/note';
  const ticket = await customer.post(path('customer', id), {
    category: 'trading', subject: 'Conversion', message: 'Public message', operationId: op.id,
  }).expect(201);
  const thread = path('customer', id) + '/' + ticket.body.ticketId;
  const before = await customer.get(thread).expect(200);
  const data = { content: 'Private first note', version: 0 };
  const key = randomUUID();
  await customer.get(note).expect(401);
  await support.get(note).expect(403);
  await support.post(note, data).expect(403);
  await ops.get(note.replace(id, other)).expect(403);
  await ops.get(note.replace(op.id, randomUUID())).expect(404);
  await ops.get(note).expect(200, { operationId: op.id, note: null });
  await ops.post(note, { ...data, balance: '1000' }).expect(400);
  await ops.post(note, { ...data, content: ' ' }).expect(400);
  await ops.post(note, { ...data, version: 1 }).expect(409);
  const receipt = { operationId: op.id, version: 1 };
  await Promise.all([ops.post(note, data, key).expect(200, receipt), ops.post(note, data, key).expect(200, receipt)]);
  await ops.post(note, data).expect(409);
  await ops.post(note, { content: 'Changed', version: 1 }, key).expect(409);
  const edits = await Promise.all(['A', 'B'].map(content => ops.post(note, { content, version: 1 })));
  expect(edits.map(x => x.status).sort()).toEqual([200,409]);
  await ops.post(note, data, key).expect(200, receipt);
  const after = await ops.get(note).expect(200);
  expect(after.body.note).toMatchObject({
    content: edits[0].status === 200 ? 'A' : 'B', version: 2, updatedBy: ops.id, updatedAt: expect.any(String),
  });
  expect((await customer.get(thread).expect(200)).body).toEqual(before.body);
  expect(await operations.findForClient(id, op.id)).toEqual(original);
  const entries = await postgres.query('SELECT * FROM api.command_receipts WHERE record_id=$1', [op.id]);
  expect(entries.rows).toHaveLength(2);
  expect(JSON.stringify(entries.rows)).not.toContain(data.content);
  await postgres.query(`UPDATE auth.staff_profile_grants SET revoked_at=now(), revoked_by=$2,
    revoke_reason='end', revoke_reference='fixture' WHERE user_id=$1`, [ops.id, support.id]);
  await ops.post(note, data, key).expect(403);
  await ops.get(note).expect(403);
}, 15000);

it('gives an auditor only scoped, immutable references and records denied attempts outside client history', async () => {
  const id = await client();
  const other = await client();
  const customer = await login('customer', id);
  const support = await login('staff', id, 'customer_support.standard');
  const auditor = await login('staff', id, 'audit_read_only.standard');
  const audit = '/api/v1/backoffice/clients/' + id + '/audit';
  const input = { category: 'account', subject: 'Private subject', message: 'Private customer message' };
  const key = randomUUID();
  const created = await customer.post(path('customer', id), input, key).expect(201);
  await customer.post(path('customer', id), input, key).expect(201);
  const requestId = created.headers['x-request-id'];
  const ticketId = created.body.ticketId;
  const thread = path('staff', id) + '/' + ticketId;
  const read = await support.get(thread).expect(200);
  await support.post(thread + '/note', { message: 'Internal note' }).expect(201);
  await customer.get(audit).expect(401);
  const denial = await support.get(audit).expect(403);
  await auditor.get(audit.replace(id, other)).expect(403);
  await auditor.get(thread).expect(403);
  await auditor.get(audit).query({ from: '2026-02-29T00:00:00Z' }).expect(400);
  await auditor.get(audit).query({ from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' }).expect(400);
  const history = await auditor.get(audit).query({ recordId: ticketId }).expect(200);
  expect(history.body.events.map(e => e.action)).toEqual(['support.note','support.read','support.created']);
  expect(history.body.events[1]).toMatchObject({ requestId: read.headers['x-request-id'], actorId: support.id });
  for (const value of [key, input.subject, input.message, 'Internal note']) expect(history.text).not.toContain(value);
  const exact = await auditor.get(audit).query({ requestId }).expect(200);
  expect(exact.body.events).toEqual([history.body.events[2]]);
  const after = await auditor.get(audit).query({ after: history.body.events[1].id }).expect(200);
  expect(after.body.events).toEqual(exact.body.events);
  const denied = await postgres.query('SELECT result, client_id FROM api.audit_events WHERE request_id=$1',
    [denial.headers['x-request-id']]);
  expect(denied.rows).toEqual([{ result: 'denied', client_id: null }]);
  expect((await auditor.get(audit).query({ requestId: denial.headers['x-request-id'] }).expect(200)).body.events).toEqual([]);
  const trace = await auditor.get(audit).query({ requestId: history.headers['x-request-id'] }).expect(200);
  expect(trace.body.events[0].action).toBe('audit.read');
  await expect(postgres.query('UPDATE api.audit_events SET action=$1 WHERE request_id=$2', ['changed',requestId]))
    .rejects.toThrow('append-only');
  await expect(postgres.query('DELETE FROM api.audit_events WHERE request_id=$1', [requestId])).rejects.toThrow('append-only');
}, 15000);

it('uses UTC date boundaries and stable cursors in both support list directions', async () => {
  const id = await client();
  const customer = await login('customer', id);
  const support = await login('staff', id, 'customer_support.standard');
  const { rows } = await postgres.query(
    `INSERT INTO support.tickets(client_id, category, subject, created_at)
     SELECT $1, 'account', 'Ticket ' || i, '2026-01-01T00:00:00Z'::timestamptz + (i/2) * interval '1 day'
     FROM generate_series(0,51) i RETURNING id, created_at`, [id],
  );
  rows.sort((a,b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
  for (const [actor, url] of [[customer, path('customer',id)], [support, '/api/v1/support/staff/queues/support/tickets']]) {
    await actor.get(url).query({ order: 'unknown' }).expect(400);
    await actor.get(url).query({ from: '2026-01-01' }).expect(400);
    const day = await actor.get(url).query({ from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' }).expect(200);
    expect(day.body.tickets.map(t => t.id)).toEqual(rows.slice(0,2).map(r => r.id));
    for (const order of ['oldest','newest']) {
      const first = await actor.get(url).query({ order }).expect(200);
      expect(first.body.tickets).toHaveLength(50);
      const second = await actor.get(url).query({ order, after: first.body.nextCursor }).expect(200);
      expect(second.body.nextCursor).toBe(null);
      const ids = [...first.body.tickets,...second.body.tickets].map(t => t.id);
      expect(ids).toEqual((order === 'oldest' ? rows : rows.toReversed()).map(t => t.id));
    }
  }
}, 15000);

it('protects scoped records until the last applicable hold is released without deleting data', async () => {
  const id = await client();
  const other = await client();
  const compliance = await login('staff', id, 'compliance.standard');
  const support = await login('staff', id, 'customer_support.standard');
  const url = '/api/v1/backoffice/clients/' + id + '/retention-holds';
  const input = { scope: 'support', reason: 'Investigation', reference: 'case-123' };
  await support.get(url).expect(403);
  await support.post(url, input).expect(403);
  await compliance.post(url.replace(id, other), input).expect(403);
  await compliance.post(url, { ...input, scope: 'ticket' }).expect(400);
  await compliance.post(url, { ...input, scope: 'ticket', ticketId: randomUUID() }).expect(404);
  const { rows: [ticket] } = await postgres.query(
    "INSERT INTO support.tickets(client_id, subject, category, queue) VALUES ($1, 'Synthetic record', 'account','compliance') RETURNING id", [id],
  );
  const key = randomUUID();
  const a = await compliance.post(url, input, key).expect(200);
  await compliance.post(url, input, key).expect(200, a.body);
  await compliance.post(url, { ...input, scope: 'operations' }, key).expect(409);
  const b = await compliance.post(url, { ...input, scope: 'ticket', ticketId: ticket.id }).expect(200);
  const remove = () => postgres.query('DELETE FROM support.tickets WHERE id=$1 AND client_id=$2', [ticket.id,id]);
  await expect(remove()).rejects.toThrow('Record under retention hold');
  const end = { reason: 'Review closed', reference: 'closure-123' };
  const release = (hold, token) => compliance.post(url + '/' + hold + '/release', end, token);
  const repeat = randomUUID();
  const released = await release(a.body.holdId, repeat).expect(200);
  await release(a.body.holdId, repeat).expect(200, released.body);
  await expect(remove()).rejects.toThrow('Record under retention hold');
  const active = await compliance.get(url).query({ state: 'active' }).expect(200);
  expect(active.body.holds.map(h=>h.id)).toEqual([b.body.holdId]);
  await release(b.body.holdId, randomUUID()).expect(200);
  const decisions = await compliance.get(url).query({ state: 'released' }).expect(200);
  expect(decisions.body.holds).toHaveLength(2);
  expect(decisions.body.holds[0]).toMatchObject({ reason: input.reason, releaseReason: end.reason, releasedBy: compliance.id });
  expect((await postgres.query('SELECT 1 FROM support.tickets WHERE id=$1', [ticket.id])).rowCount).toBe(1);
  expect((await remove()).rowCount).toBe(1);
}, 15000);
