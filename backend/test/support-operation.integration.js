import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { OperationsService } from '../dist/operations/operations.service.js';

// R4. GET /support/{audience}/clients/{clientId}/tickets?operationId=… lists tickets linked to one operation.
let f;
let operations;
let schemas;
const clients = [];

// OpenAPI 3.0 "nullable" is not JSON Schema: translate it so Ajv can validate real responses.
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
  operations = f.app.get(OperationsService);
  const { body } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const list = body.paths['/api/v1/support/{audience}/clients/{clientId}/tickets'].get;
  expect(list.parameters.find(p => p.name === 'operationId')).toMatchObject({ in: 'query', required: false });
  const ajv = new Ajv({ strict: false, allErrors: true });
  ajv.addFormat('uuid', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  ajv.addFormat('date-time', v => !Number.isNaN(Date.parse(v)));
  // The list uses anyOf: an empty page is valid for both variants.
  const [customer, staff] = list.responses['200'].content['application/json'].schema.anyOf;
  schemas = { customer: ajv.compile(jsonSchema(customer)), staff: ajv.compile(jsonSchema(staff)) };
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

async function operation(clientId) {
  const id = randomUUID();
  await operations.register({ id, clientId, kind: 'fiat_withdrawal' });
  return id;
}

function valid(validate, body) {
  if (!validate(body)) throw new Error(JSON.stringify(validate.errors, null, 2));
}

const tickets = (audience, id) => `support/${audience}/clients/${id}/tickets`;
const ids = res => res.body.tickets.map(t => t.id);

it('finds tickets of one operation for the customer and staff, together with status, period and cursor', async () => {
  const id = await client();
  const other = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const compliance = await f.account(id, 'compliance.standard');
  const [a, b, foreign] = [await operation(id), await operation(id), await operation(other)];
  const create = async (operationId, subject) => (await customer.post(tickets('customer', id))
    .send({ category: 'payments', subject, message: 'Where is my transfer?', operationId }).expect(201)).body.ticketId;
  const first = await create(a, 'First about A');
  const second = await create(a, 'Second about A');
  const third = await create(b, 'About B');
  // Fixed creation times for the period check.
  await f.db.query(`UPDATE support.tickets SET created_at = CASE id
      WHEN $1::uuid THEN '2026-12-21T09:00:00Z'::timestamptz WHEN $2::uuid THEN '2026-12-22T09:00:00Z'::timestamptz
      ELSE '2026-12-21T10:00:00Z'::timestamptz END WHERE id = ANY($3::uuid[])`,
    [first, second, [first, second, third]]);

  for (const [actor, audience, validate] of [[customer, 'customer', schemas.customer], [support, 'staff', schemas.staff]]) {
    const url = tickets(audience, id);
    const byA = await actor.get(url).query({ operationId: a }).expect(200);
    expect(ids(byA)).toEqual([first, second]);
    valid(validate, byA.body);
    expect((await actor.get(url).query({ operationId: a.toUpperCase(), order: 'newest' }).expect(200)).body.tickets.map(t => t.id))
      .toEqual([second, first]);
    expect(ids(await actor.get(url).query({ operationId: b }).expect(200))).toEqual([third]);
    // Period and cursor combine with the filter.
    const day = { from: '2026-12-21T00:00:00Z', to: '2026-12-22T00:00:00Z' };
    expect(ids(await actor.get(url).query({ operationId: a, ...day }).expect(200))).toEqual([first]);
    expect(ids(await actor.get(url).query({ operationId: a, after: first }).expect(200))).toEqual([second]);
    // Unknown and foreign operations look the same: an empty page that matches the Swagger schema.
    const unknown = await actor.get(url).query({ operationId: randomUUID() }).expect(200);
    const alien = await actor.get(url).query({ operationId: foreign }).expect(200);
    expect(unknown.body).toEqual({ tickets: [], nextCursor: null });
    expect(alien.body).toEqual(unknown.body);
    valid(validate, unknown.body);
    await actor.get(url).query({ operationId: 'not-a-uuid' }).expect(400);
    // The old call without the filter is unchanged.
    expect(ids(await actor.get(url).expect(200))).toEqual([first, third, second]);
  }

  // Status combines with the filter.
  await support.post(`${tickets('staff', id)}/${second}/status`).send({ status: 'awaiting_customer', reason: 'Need date', version: 1 }).expect(201);
  expect(ids(await customer.get(tickets('customer', id)).query({ operationId: a, status: 'awaiting_customer' }).expect(200))).toEqual([second]);
  expect(ids(await customer.get(tickets('customer', id)).query({ operationId: a, status: 'open' }).expect(200))).toEqual([first]);

  // No new fields in the response.
  const listed = await customer.get(tickets('customer', id)).query({ operationId: a }).expect(200);
  expect(listed.text).not.toContain('operationId');
  expect(listed.text).not.toContain(a);

  // Staff without operation.reference.read gets 403 before any lookup, even for an unknown operation.
  await compliance.get(tickets('staff', id)).query({ operationId: a }).expect(403);
  await compliance.get(tickets('staff', id)).query({ operationId: randomUUID() }).expect(403);
  await compliance.get(tickets('staff', id)).expect(200);
}, 30000);

it('keeps queue scope and access checks while filtering by operation', async () => {
  const id = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const ops = await f.account(id, 'operations.standard');
  const stranger = await f.account(await client());
  const a = await operation(id);
  const make = async subject => (await customer.post(tickets('customer', id))
    .send({ category: 'payments', subject, message: 'Question', operationId: a }).expect(201)).body.ticketId;
  const kept = await make('Stays with support');
  const moved = await make('Goes to operations');
  await support.post(`${tickets('staff', id)}/${moved}/escalate`).send({ queue: 'operations', reason: 'Check payout', version: 1 }).expect(201);

  // Operations sees only the ticket in its queue; Support sees both.
  expect(ids(await ops.get(tickets('staff', id)).query({ operationId: a }).expect(200))).toEqual([moved]);
  expect(ids(await support.get(tickets('staff', id)).query({ operationId: a }).expect(200))).toEqual([kept, moved]);
  // A cursor from outside the visible queue opens nothing.
  expect(ids(await ops.get(tickets('staff', id)).query({ operationId: a, after: kept }).expect(200))).toEqual([]);

  // Another customer and a customer whose link ended are denied.
  await stranger.get(tickets('customer', id)).query({ operationId: a }).expect(403);
  await f.identity.endMembership(id, customer.membership.id);
  await customer.get(tickets('customer', id)).query({ operationId: a }).expect(403);
  // A revoked grant ends staff access.
  await f.db.query(`UPDATE auth.staff_profile_grants SET revoked_at = now(), revoked_by = $2,
    revoke_reason = 'end', revoke_reference = 'fixture' WHERE id = $1`, [ops.grantId, support.id]);
  await ops.get(tickets('staff', id)).query({ operationId: a }).expect(403);
}, 30000);
