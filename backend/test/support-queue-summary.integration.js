import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

// R6. GET /support/staff/queues/{queue}/tickets/summary counts a queue's tickets by status.
let f;
let validate;
let openapi;
const clients = [];
// A second profile with the same queue permission: two live grants for one client must not double the count.
const twin = 'r6.twin.' + randomUUID();
const statuses = ['open', 'awaiting_customer', 'awaiting_staff', 'escalated', 'resolved', 'closed'];
const zero = Object.fromEntries(statuses.map(s => [s, 0]));
const path = '/api/v1/support/staff/queues/{queue}/tickets/summary';

function jsonSchema(node) {
  if (Array.isArray(node)) return node.map(jsonSchema);
  if (!node || typeof node !== 'object') return node;
  const { nullable, example, examples, title, description, ...rest } = node;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, jsonSchema(v)]));
  if (nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
  return out;
}

function valid(body) {
  if (!validate(body)) throw new Error(JSON.stringify(validate.errors, null, 2));
}

beforeAll(async () => {
  f = await cabinet();
  openapi = (await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200)).body;
  const ajv = new Ajv({ strict: false, allErrors: true });
  validate = ajv.compile(jsonSchema(openapi.paths[path].get.responses['200'].content['application/json'].schema));
  await f.db.query("INSERT INTO auth.staff_profiles(code, role_code, is_standard) VALUES ($1, 'customer_support', false)", [twin]);
  await f.db.query("INSERT INTO auth.staff_profile_permissions(profile_code, permission) VALUES ($1, 'support.queue.support')", [twin]);
});

afterAll(async () => {
  if (!f) return;
  try {
    for (const table of ['support.activity', 'support.tickets']) {
      await f.db.query(`DELETE FROM ${table} WHERE client_id = ANY($1::uuid[])`, [clients]);
    }
    await f.db.query('DELETE FROM auth.staff_profile_grants WHERE profile_code = $1', [twin]);
    await f.db.query('DELETE FROM auth.staff_profile_permissions WHERE profile_code = $1', [twin]);
    await f.db.query('DELETE FROM auth.staff_profiles WHERE code = $1', [twin]);
  } finally {
    await f.close();
  }
}, 30000);

async function client() {
  const id = await f.client();
  clients.push(id);
  return id;
}

async function seed(clientId, rows) {
  const { rows: created } = await f.db.query(
    `INSERT INTO support.tickets(client_id, category, subject, status, created_at)
     SELECT $1, 'payments', 'Secret subject R6', r.status, r.at
     FROM jsonb_to_recordset($2::jsonb) AS r(status text, at timestamptz)
     RETURNING id, status, queue, version`, [clientId, JSON.stringify(rows)],
  );
  return created;
}

const many = (count, status, day) => Array.from({ length: count }, (_, k) => ({
  status, at: new Date(Date.UTC(2026, 11, day) + k * 60_000).toISOString(),
}));

it('describes the summary in Swagger with an empty and a filled example', () => {
  const op = openapi.paths[path].get;
  expect(op.parameters.map(p => p.name).toSorted()).toEqual(['from', 'queue', 'to']);
  const content = op.responses['200'].content['application/json'];
  expect(Object.keys(content.examples).toSorted()).toEqual(['empty', 'filled']);
  expect(content.examples.empty.value).toEqual({ total: 0, byStatus: zero });
  valid(content.examples.empty.value);
  valid(content.examples.filled.value);
  const { total, byStatus } = content.examples.filled.value;
  expect(Object.values(byStatus).reduce((a, b) => a + b, 0)).toBe(total);
  // The route with "summary" must not be taken for a ticket list: the list path stays separate.
  expect(openapi.paths['/api/v1/support/staff/queues/{queue}/tickets'].get).toBeDefined();
});

it('counts every page of permitted tickets once, follows a transfer and audits the read', async () => {
  const first = await client();
  const second = await client();
  const foreign = await client();
  const support = await f.account(first, 'customer_support.standard');
  await f.grant(support.id, second, 'customer_support.standard');
  await f.grant(support.id, first, twin);
  const revoked = await f.grant(support.id, foreign, 'customer_support.standard');
  await f.db.query("UPDATE auth.staff_profile_grants SET revoked_at = now(), revoked_by = $2, revoke_reason = 'test', revoke_reference = 'test' WHERE id = $1",
    [revoked, support.id]);

  // 52 permitted tickets over two clients (more than one page), none escalated; one ticket of another client.
  const own = await seed(first, [...many(20, 'open', 10), ...many(6, 'awaiting_customer', 11), ...many(4, 'awaiting_staff', 12)]);
  await seed(second, [...many(12, 'resolved', 15), ...many(10, 'closed', 16)]);
  await seed(foreign, many(1, 'open', 10));

  const url = 'support/staff/queues/support/tickets/summary';
  const full = await support.get(url).expect(200);
  expect(full.headers['cache-control']).toBe('no-store');
  expect(full.body).toEqual({ total: 52, byStatus: { ...zero, open: 20, awaiting_customer: 6, awaiting_staff: 4, resolved: 12, closed: 10 } });
  valid(full.body);
  expect(Object.keys(full.body.byStatus)).toEqual(statuses);
  // Only counts: no subjects, client names or operation ids.
  expect(full.text).not.toMatch(/Secret subject|Test client|clientId|operation/);
  const audit = await f.db.query('SELECT action, result, client_id, record_id FROM api.audit_events WHERE request_id = $1',
    [full.headers['x-request-id']]);
  expect(audit.rows).toEqual([{ action: 'support.queue.summary', result: 'success', client_id: null, record_id: null }]);

  // The period is the creation date in UTC: from inclusive, to exclusive.
  expect((await support.get(url).query({ from: '2026-12-15T00:00:00Z' }).expect(200)).body)
    .toEqual({ total: 22, byStatus: { ...zero, resolved: 12, closed: 10 } });
  expect((await support.get(url).query({ from: '2026-12-10T00:00:00Z', to: '2026-12-11T00:00:00Z' }).expect(200)).body)
    .toEqual({ total: 20, byStatus: { ...zero, open: 20 } });
  await support.get(url).query({ from: '2026-12-15T00:00:00Z', to: '2026-12-15T00:00:00Z' }).expect(400);
  await support.get(url).query({ status: 'open' }).expect(400);

  // A ticket moved to another queue leaves this summary.
  const moved = own.find(t => t.status === 'open');
  await support.post(`support/staff/clients/${first}/tickets/${moved.id}/escalate`)
    .send({ queue: 'operations', version: moved.version, reason: 'Needs operations' }).expect(201);
  expect((await support.get(url).expect(200)).body)
    .toEqual({ total: 51, byStatus: { ...zero, open: 19, awaiting_customer: 6, awaiting_staff: 4, resolved: 12, closed: 10 } });
}, 60000);

it('returns zeros for an empty queue with the right and 403 without it', async () => {
  const id = await client();
  const finance = await f.account(id, 'finance_reconciliation.standard');
  const empty = await finance.get('support/staff/queues/finance/tickets/summary').expect(200);
  expect(empty.body).toEqual({ total: 0, byStatus: zero });
  valid(empty.body);

  await finance.get('support/staff/queues/support/tickets/summary').expect(403);
  const auditor = await f.account(id, 'audit_read_only.standard');
  await auditor.get('support/staff/queues/finance/tickets/summary').expect(403);
  await finance.get('support/staff/queues/billing/tickets/summary').expect(400);
  const customer = await f.account(id);
  await customer.get('support/staff/queues/finance/tickets/summary').expect(401);
  // The ticket list next to it still works and is not shadowed by the summary route.
  expect((await finance.get('support/staff/queues/finance/tickets').expect(200)).body).toEqual({ tickets: [], nextCursor: null });
}, 30000);
