import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { OperationsService } from '../dist/operations/operations.service.js';

// R9. GET /support/{audience}/clients/{clientId}/tickets/{ticketId}/activity/{activityId}.
let f;
let openapi;
let schemas;
const clients = [];
const path = '/api/v1/support/{audience}/clients/{clientId}/tickets/{ticketId}/activity/{activityId}';

function jsonSchema(node) {
  if (Array.isArray(node)) return node.map(jsonSchema);
  if (!node || typeof node !== 'object') return node;
  const { nullable, example, examples, title, description, ...rest } = node;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, jsonSchema(v)]));
  if (nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
  if (nullable && Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
  return out;
}

function valid(validate, body) {
  if (!validate(body)) throw new Error(JSON.stringify(validate.errors, null, 2));
}

beforeAll(async () => {
  f = await cabinet();
  openapi = (await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200)).body;
  const ajv = new Ajv({ strict: false, allErrors: true });
  ajv.addFormat('uuid', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  ajv.addFormat('date-time', v => !Number.isNaN(Date.parse(v)));
  const response = openapi.paths[path].get.responses['200'].content['application/json'];
  const [customer, staff] = response.schema.oneOf;
  schemas = { customer: ajv.compile(jsonSchema(customer)), staff: ajv.compile(jsonSchema(staff)), examples: response.examples };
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

const tickets = (audience, id) => `support/${audience}/clients/${id}/tickets`;

it('describes both response shapes in Swagger', () => {
  const op = openapi.paths[path].get;
  expect(op.parameters.filter(p => p.in === 'path').map(p => p.name).toSorted())
    .toEqual(['activityId', 'audience', 'clientId', 'ticketId']);
  expect(op.responses['200'].content['application/json'].schema.oneOf).toHaveLength(2);
  valid(schemas.customer, schemas.examples.customer.value);
  valid(schemas.staff, schemas.examples.staff.value);
  expect(schemas.customer(schemas.examples.staff.value)).toBe(false);
  expect(schemas.staff(schemas.examples.customer.value)).toBe(false);
});

it('returns each entry exactly as the timeline shows it and hides the rest with one 404', async () => {
  const id = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const compliance = await f.account(id, 'compliance.standard');
  const operations = await f.account(id, 'operations.standard');
  const op = randomUUID();
  await f.app.get(OperationsService).register({ id: op, clientId: id, kind: 'fiat_deposit' });

  const ticket = (await customer.post(tickets('customer', id))
    .send({ category: 'payments', subject: 'Where is my money', message: 'Please check' }).expect(201)).body.ticketId;
  const other = (await customer.post(tickets('customer', id))
    .send({ category: 'account', subject: 'Other question', message: 'Another one' }).expect(201)).body.ticketId;
  const staffUrl = `${tickets('staff', id)}/${ticket}`;
  await support.post(`${staffUrl}/reply`).send({ message: 'Looking into it' }).expect(201);
  await support.post(`${staffUrl}/note`).send({ message: 'Support only note' }).expect(201);
  await support.post(`${staffUrl}/link-operation`).send({ operationId: op }).expect(201);
  const { version } = (await support.get(staffUrl).expect(200)).body.ticket;
  await support.post(`${staffUrl}/escalate`).send({ queue: 'compliance', version, reason: 'Needs review' }).expect(201);
  await compliance.post(`${staffUrl}/note`).send({ message: 'Compliance only note' }).expect(201);

  const all = (await f.db.query('SELECT id, kind, note_queue FROM support.activity WHERE ticket_id = $1 ORDER BY created_at, id', [ticket])).rows;
  const byKind = kind => all.filter(e => e.kind === kind);
  expect(all.map(e => e.kind)).toEqual(['created', 'reply', 'note', 'operation_linked', 'escalated', 'note']);
  const [otherEntry] = (await f.db.query('SELECT id FROM support.activity WHERE ticket_id = $1', [other])).rows;

  // Who sees what: the customer only created and reply; support its own note and the operation link;
  // compliance its own note but not the operation link (no operation.reference.read).
  const expected = {
    customer: ['created', 'reply'],
    support: ['created', 'reply', 'note:support', 'operation_linked', 'escalated'],
    compliance: ['created', 'reply', 'escalated', 'note:compliance'],
  };
  const label = e => (e.kind === 'note' ? `note:${e.note_queue ?? e.noteQueue}` : e.kind);
  for (const [name, actor, audience] of [['customer', customer, 'customer'], ['support', support, 'staff'], ['compliance', compliance, 'staff']]) {
    const url = `${tickets(audience, id)}/${ticket}`;
    const timeline = (await actor.get(url).expect(200)).body.activity;
    expect(timeline.map(e => (name === 'customer' ? e.kind : label(e)))).toEqual(expected[name]);
    for (const entry of timeline) {
      const res = await actor.get(`${url}/activity/${entry.id}`).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual(entry);
      valid(schemas[audience], res.body);
      if (audience === 'customer') expect(Object.keys(res.body).toSorted()).toEqual(['audience', 'body', 'createdAt', 'id', 'kind']);
    }
    // Hidden entries, an entry of another ticket and an unknown id all give the same 404.
    const hidden = all.filter(e => !timeline.some(t => t.id === e.id));
    const misses = [...hidden.map(e => e.id), otherEntry.id, randomUUID()];
    const bodies = [];
    for (const miss of misses) bodies.push((await actor.get(`${url}/activity/${miss}`).expect(404)).body);
    expect(bodies[0]).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(new Set(bodies.map(({ requestId, ...rest }) => JSON.stringify(rest))).size).toBe(1);
  }
  // The operation link needs operation.reference.read: operations has it but not the compliance queue.
  await operations.get(`${staffUrl}/activity/${byKind('operation_linked')[0].id}`).expect(404);

  // Wrong ticket for the client, malformed ids and extra query fields.
  const foreign = await client();
  await customer.get(`${tickets('customer', foreign)}/${ticket}/activity/${all[0].id}`).expect(403);
  await customer.get(`${tickets('customer', id)}/${randomUUID()}/activity/${all[0].id}`).expect(404);
  await customer.get(`${tickets('customer', id)}/${ticket}/activity/not-a-uuid`).expect(400);
  await customer.get(`${tickets('customer', id)}/${ticket}/activity/${all[0].id}`).query({ after: all[0].id }).expect(400);
  await customer.get(`${staffUrl}/activity/${all[0].id}`).expect(401);
}, 60000);

it('audits staff reads and refuses access after it is revoked', async () => {
  const id = await client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const ticket = (await customer.post(tickets('customer', id))
    .send({ category: 'other', subject: 'Question', message: 'Hello' }).expect(201)).body.ticketId;
  const [{ id: entry }] = (await f.db.query('SELECT id FROM support.activity WHERE ticket_id = $1', [ticket])).rows;
  const staffUrl = `${tickets('staff', id)}/${ticket}/activity/${entry}`;
  const customerUrl = `${tickets('customer', id)}/${ticket}/activity/${entry}`;

  const read = await support.get(staffUrl).expect(200);
  const audit = await f.db.query('SELECT action, result, client_id, record_id FROM api.audit_events WHERE request_id = $1',
    [read.headers['x-request-id']]);
  expect(audit.rows).toEqual([{ action: 'support.activity.read', result: 'success', client_id: id, record_id: ticket }]);
  const own = await customer.get(customerUrl).expect(200);
  expect((await f.db.query('SELECT 1 FROM api.audit_events WHERE request_id = $1', [own.headers['x-request-id']])).rowCount).toBe(0);

  await f.db.query(
    "UPDATE auth.staff_profile_grants SET revoked_at = now(), revoked_by = $2, revoke_reason = 'test', revoke_reference = 'test' WHERE id = $1",
    [support.grantId, support.id],
  );
  await support.get(staffUrl).expect(403);
  await f.identity.endMembership(id, customer.membership.id);
  await customer.get(customerUrl).expect(403);
}, 30000);
