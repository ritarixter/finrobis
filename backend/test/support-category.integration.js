import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { OperationsService } from '../dist/operations/operations.service.js';

// R5. Both support lists accept an optional category: account, payments, trading or other.
let f;
let schemas;
const clients = [];

function jsonSchema(node) {
  if (Array.isArray(node)) return node.map(jsonSchema);
  if (!node || typeof node !== 'object') return node;
  const { nullable, example, examples, title, description, ...rest } = node;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, jsonSchema(v)]));
  if (nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
  return out;
}

beforeAll(async () => {
  f = await cabinet();
  const { body } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const clientList = body.paths['/api/v1/support/{audience}/clients/{clientId}/tickets'].get;
  const queueList = body.paths['/api/v1/support/staff/queues/{queue}/tickets'].get;
  for (const op of [clientList, queueList]) {
    expect(op.parameters.find(p => p.name === 'category')).toMatchObject({
      in: 'query', required: false, schema: { enum: ['account', 'payments', 'trading', 'other'] },
    });
  }
  const ajv = new Ajv({ strict: false, allErrors: true });
  ajv.addFormat('uuid', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  ajv.addFormat('date-time', v => !Number.isNaN(Date.parse(v)));
  const [customer, staff] = clientList.responses['200'].content['application/json'].schema.anyOf;
  schemas = {
    customer: ajv.compile(jsonSchema(customer)), staff: ajv.compile(jsonSchema(staff)),
    queue: ajv.compile(jsonSchema(queueList.responses['200'].content['application/json'].schema)),
  };
});

afterAll(async () => {
  if (!f) return;
  try {
    for (const table of ['support.activity', 'support.tickets', 'operations.customer_operations']) {
      await f.db.query(`DELETE FROM ${table} WHERE client_id = ANY($1::uuid[])`, [clients]);
    }
  } finally {
    await f.close();
  }
});

async function client() {
  const id = await f.client();
  clients.push(id);
  return id;
}

// Tickets inserted directly with fixed times: same-time pairs exercise the (createdAt, id) cursor.
async function seed(clientId, rows) {
  const { rows: created } = await f.db.query(
    `INSERT INTO support.tickets(client_id, category, subject, status, created_at, operation_id)
     SELECT $1, r.category, 'Synthetic', r.status, r.at, r.op
     FROM jsonb_to_recordset($2::jsonb) AS r(category text, status text, at timestamptz, op uuid)
     RETURNING id, category, status, created_at`, [clientId, JSON.stringify(rows)],
  );
  return created;
}

function valid(validate, body) {
  if (!validate(body)) throw new Error(JSON.stringify(validate.errors, null, 2));
}

const sorted = (rows, order) => rows.toSorted((a, b) => (a.created_at - b.created_at || (a.id < b.id ? -1 : 1)) * (order === 'newest' ? -1 : 1));
const ids = res => res.body.tickets.map(t => t.id);

async function all(actor, url, query) {
  const out = [];
  for (let after; ;) {
    const { body } = await actor.get(url).query({ ...query, ...(after ? { after } : {}) }).expect(200);
    out.push(...body.tickets.map(t => t.id));
    if (!body.nextCursor) return out;
    after = body.nextCursor;
  }
}

it('filters payments for the customer and in the staff queue, with status, period, both orders and cursor', async () => {
  const id = await client();
  const other = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const at = k => new Date(Date.UTC(2026, 11, 20) + Math.floor(k / 2) * 3_600_000).toISOString();
  // 53 payments (pairs share a timestamp), 4 of other categories, one payment of another client.
  const rows = await seed(id, [
    ...Array.from({ length: 53 }, (_, k) => ({ category: 'payments', status: k % 5 ? 'open' : 'resolved', at: at(k) })),
    ...['account', 'trading', 'other', 'account'].map((category, k) => ({ category, status: 'open', at: at(k) })),
  ]);
  const [foreign] = await seed(other, [{ category: 'payments', status: 'open', at: at(0) }]);
  const payments = rows.filter(r => r.category === 'payments');
  const customerUrl = `support/customer/clients/${id}/tickets`;
  const queueUrl = 'support/staff/queues/support/tickets';

  for (const order of ['oldest', 'newest']) {
    const expected = sorted(payments, order).map(r => r.id);
    expect(await all(customer, customerUrl, { category: 'payments', order })).toEqual(expected);
    expect(await all(support, `support/staff/clients/${id}/tickets`, { category: 'payments', order })).toEqual(expected);
    expect(await all(support, queueUrl, { category: 'payments', order })).toEqual(expected);
  }
  const first = await customer.get(customerUrl).query({ category: 'payments' }).expect(200);
  expect(first.body.tickets).toHaveLength(50);
  expect(first.body.tickets.every(t => t.category === 'payments')).toBe(true);
  valid(schemas.customer, first.body);
  const queuePage = await support.get(queueUrl).query({ category: 'payments' }).expect(200);
  expect(queuePage.text).not.toContain(foreign.id);
  valid(schemas.queue, queuePage.body);

  // Status and period combine with the category.
  const resolved = sorted(payments.filter(r => r.status === 'resolved'), 'oldest').map(r => r.id);
  expect(ids(await customer.get(customerUrl).query({ category: 'payments', status: 'resolved' }).expect(200))).toEqual(resolved);
  expect(ids(await support.get(queueUrl).query({ category: 'payments', status: 'resolved' }).expect(200))).toEqual(resolved);
  const window = { from: '2026-12-20T00:00:00Z', to: '2026-12-20T01:00:00Z' };
  const early = sorted(payments.filter(r => r.created_at < new Date(window.to)), 'oldest').map(r => r.id);
  expect(early).toHaveLength(2);
  expect(ids(await customer.get(customerUrl).query({ category: 'payments', ...window }).expect(200))).toEqual(early);
  expect(ids(await support.get(queueUrl).query({ category: 'payments', ...window }).expect(200))).toEqual(early);

  // No match: an empty page that fits the schema.
  const accountOnly = await customer.get(customerUrl).query({ category: 'trading', status: 'resolved' }).expect(200);
  expect(accountOnly.body).toEqual({ tickets: [], nextCursor: null });
  valid(schemas.customer, accountOnly.body);
  valid(schemas.queue, (await support.get(queueUrl).query({ category: 'trading', status: 'resolved' }).expect(200)).body);

  // Unknown values give 400; the old call returns every category.
  for (const url of [customerUrl, queueUrl]) {
    await (url === customerUrl ? customer : support).get(url).query({ category: 'Payments' }).expect(400);
    await (url === customerUrl ? customer : support).get(url).query({ category: 'loans' }).expect(400);
  }
  expect((await all(customer, customerUrl, {})).toSorted()).toEqual(rows.map(r => r.id).toSorted());
  // Another client's tickets stay out of reach.
  await customer.get(`support/customer/clients/${other}/tickets`).query({ category: 'payments' }).expect(403);
}, 30000);

it('combines category with operationId and keeps the operation permission for staff', async () => {
  const id = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const compliance = await f.account(id, 'compliance.standard');
  const op = randomUUID();
  await f.app.get(OperationsService).register({ id: op, clientId: id, kind: 'fiat_deposit' });
  const [paid, asked] = await seed(id, [
    { category: 'payments', status: 'open', at: '2026-12-21T09:00:00Z', op },
    { category: 'account', status: 'open', at: '2026-12-21T10:00:00Z', op },
    { category: 'payments', status: 'open', at: '2026-12-21T11:00:00Z' },
  ]);
  expect(ids(await customer.get(`support/customer/clients/${id}/tickets`).query({ operationId: op, category: 'payments' }).expect(200))).toEqual([paid.id]);
  expect(ids(await support.get(`support/staff/clients/${id}/tickets`).query({ operationId: op, category: 'account' }).expect(200))).toEqual([asked.id]);
  await compliance.get(`support/staff/clients/${id}/tickets`).query({ operationId: op, category: 'payments' }).expect(403);
  // Compliance has no ticket in its queue, so the queue filter gives an empty page, not someone else's tickets.
  expect((await compliance.get('support/staff/queues/compliance/tickets').query({ category: 'payments' }).expect(200)).body)
    .toEqual({ tickets: [], nextCursor: null });
  await customer.get('support/staff/queues/support/tickets').query({ category: 'payments' }).expect(401);
}, 30000);
