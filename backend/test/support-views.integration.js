import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { digestToken } from '../dist/auth/crypto.js';
import {
  customerTicketExample, customerTicketsExample, staffTicketExample, staffTicketsExample,
} from '../dist/support/support.examples.js';

// R1. The customer and staff views of a ticket are separate, explicit contracts.
const internal = ['queue', 'version', 'actorId', 'detail', 'noteQueue', 'customerUpdatedAt', 'operationId'];
const customerTicketKeys = ['category', 'clientId', 'createdAt', 'id', 'status', 'subject', 'updatedAt'];
const customerActivityKeys = ['audience', 'body', 'createdAt', 'id', 'kind'];

let f;
let schemas;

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
  const { body } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const ajv = new Ajv({ strict: false, allErrors: true });
  ajv.addFormat('uuid', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  ajv.addFormat('date-time', v => !Number.isNaN(Date.parse(v)));
  const ok = (path, method = 'get') => body.paths[path][method].responses['200'].content['application/json'];
  const list = ok('/api/v1/support/{audience}/clients/{clientId}/tickets');
  const card = ok('/api/v1/support/{audience}/clients/{clientId}/tickets/{ticketId}');
  const queue = ok('/api/v1/support/staff/queues/{queue}/tickets');
  const compile = schema => ajv.compile(jsonSchema(schema));
  schemas = {
    raw: { list, card, queue },
    list: compile(list.schema),
    customerList: compile(list.schema.anyOf[0]), staffList: compile(list.schema.anyOf[1]),
    customerCard: compile(card.schema.oneOf[0]), staffCard: compile(card.schema.oneOf[1]),
    queue: compile(queue.schema),
  };
});

afterAll(async () => {
  if (!f) return;
  try {
    await f.db.query('DELETE FROM support.activity WHERE client_id = ANY($1::uuid[])', [await clients()]);
    await f.db.query('DELETE FROM support.tickets WHERE client_id = ANY($1::uuid[])', [await clients()]);
  } finally {
    await f.close();
  }
});

async function clients() {
  const { rows } = await f.db.query(
    'SELECT DISTINCT client_id FROM client_identity.memberships WHERE user_id = ANY($1::uuid[])', [f.users],
  );
  const { rows: staff } = await f.db.query(
    'SELECT DISTINCT client_id FROM auth.staff_profile_grants WHERE user_id = ANY($1::uuid[])', [f.users],
  );
  return [...new Set([...rows, ...staff].map(r => r.client_id))];
}

function valid(validate, body) {
  const result = validate(body);
  if (!result) throw new Error(JSON.stringify(validate.errors, null, 2));
  return result;
}

const tickets = (audience, id) => `support/${audience}/clients/${id}/tickets`;

it('validates the complete list contract for empty customer and staff pages', async () => {
  const id = await f.client();
  const customer = await f.account(id);
  const staff = await f.account(id, 'customer_support.standard');
  for (const [user, audience] of [[customer, 'customer'], [staff, 'staff']]) {
    const { body } = await user.get(tickets(audience, id)).expect(200);
    expect(body).toEqual({ tickets: [], nextCursor: null });
    valid(schemas.list, body);
  }
});

it('documents two explicit variants for list and card, and only the staff variant for the queue', async () => {
  const { list, card, queue } = schemas.raw;
  for (const content of [list, card]) {
    expect((content === list ? content.schema.anyOf : content.schema.oneOf).map(s => s.title)).toEqual(
      content === list ? ['CustomerTicketPage', 'StaffTicketPage'] : ['CustomerTicketDetails', 'StaffTicketDetails'],
    );
    expect(Object.keys(content.examples)).toEqual(['customer', 'staff']);
  }
  const customerTicket = list.schema.anyOf[0].properties.tickets.items;
  expect(customerTicket.additionalProperties).toBe(false);
  expect(Object.keys(customerTicket.properties).sort()).toEqual(customerTicketKeys);
  const customerCard = card.schema.oneOf[0].properties;
  expect(Object.keys(customerCard.ticket.properties).sort()).toEqual([...customerTicketKeys, 'operation'].sort());
  expect(Object.keys(customerCard.activity.items.properties).sort()).toEqual(customerActivityKeys);
  expect(customerCard.activity.items.additionalProperties).toBe(false);
  expect(queue.schema.title).toBe('StaffTicketPage');
  expect(queue.schema.properties.tickets.items.required).toEqual(expect.arrayContaining(['queue', 'version']));

  // The frontend examples are part of the contract too.
  valid(schemas.customerList, customerTicketsExample);
  valid(schemas.staffList, staffTicketsExample);
  valid(schemas.customerCard, customerTicketExample);
  const invalid = structuredClone(customerTicketExample);
  invalid.activity[0].kind = 'note';
  expect(schemas.customerCard(invalid)).toBe(false);
  valid(schemas.staffCard, staffTicketExample);
  valid(schemas.queue, staffTicketsExample);
  expect(schemas.customerCard(staffTicketExample)).toBe(false);
  expect(schemas.customerList(staffTicketsExample)).toBe(false);
  expect(customerTicketExample.ticket.id).toBe(staffTicketExample.ticket.id);
});

it('builds customer responses from allowed fields and keeps the visible update time after a note', async () => {
  const id = await f.client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const created = await customer.post(tickets('customer', id)).send({
    category: 'payments', subject: 'Transfer missing', message: 'Public question',
  }).expect(201);
  const { ticketId } = created.body;
  const mine = `${tickets('customer', id)}/${ticketId}`;
  const theirs = `${tickets('staff', id)}/${ticketId}`;
  await support.post(`${theirs}/reply`).send({ message: 'Public answer' }).expect(201);
  const before = await customer.get(mine).expect(200);
  const secret = 'Internal note ' + randomUUID();
  await support.post(`${theirs}/note`).send({ message: secret }).expect(201);
  const after = await customer.get(mine).expect(200);

  expect(after.body.ticket.updatedAt).toBe(before.body.ticket.updatedAt);
  expect(after.body).toEqual(before.body);
  expect(after.text).not.toContain(secret);
  for (const field of internal) expect(after.text).not.toContain(`"${field}"`);
  expect(Object.keys(after.body.ticket).sort()).toEqual(customerTicketKeys);
  for (const entry of after.body.activity) expect(Object.keys(entry).sort()).toEqual(customerActivityKeys);
  expect(after.body.activity.map(a => a.body)).toEqual(['Public question', 'Public answer']);
  valid(schemas.customerCard, after.body);

  const customerList = await customer.get(tickets('customer', id)).expect(200);
  valid(schemas.customerList, customerList.body);
  for (const field of internal) expect(customerList.text).not.toContain(`"${field}"`);
  expect(customerList.body.tickets[0].updatedAt).toBe(before.body.ticket.updatedAt);

  // Staff still gets the service variant with the note, queue and version.
  const staffCard = await support.get(theirs).expect(200);
  valid(schemas.staffCard, staffCard.body);
  expect(staffCard.body.ticket).toMatchObject({ queue: 'support', version: 1 });
  expect(new Date(staffCard.body.ticket.updatedAt) > new Date(before.body.ticket.updatedAt)).toBe(true);
  expect(staffCard.body.activity).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'note', body: secret, noteQueue: 'support', actorId: support.id }),
  ]));
  valid(schemas.staffList, (await support.get(tickets('staff', id)).expect(200)).body);
  valid(schemas.queue, (await support.get('support/staff/queues/support/tickets').expect(200)).body);

  // A customer session is not accepted on the staff route at all.
  await customer.get(theirs).expect(401);
}, 20000);

it('pages more than 50 public entries past interleaved notes and respects note queues after escalation', async () => {
  const id = await f.client();
  const customer = await f.account(id);
  const support = await f.account(id, 'customer_support.standard');
  const operations = await f.account(id, 'operations.standard');
  const compliance = await f.account(id, 'compliance.standard');
  const { body: { ticketId } } = await customer.post(tickets('customer', id)).send({
    category: 'account', subject: 'Long thread', message: 'Entry 0',
  }).expect(201);
  // 55 public replies with a support note after each one, inserted directly to stay under write limits.
  await f.db.query(
    `INSERT INTO support.activity
       (ticket_id, client_id, actor_id, audience, kind, body, note_queue, fingerprint, request_key_hash, created_at)
     SELECT $1::uuid, $2::uuid, CASE WHEN n % 2 = 0 THEN $3::uuid ELSE $4::uuid END,
       CASE WHEN n % 2 = 0 THEN 'customer' ELSE 'staff' END, 'reply', 'Entry ' || n, NULL::text, 'fixture',
       encode(sha256(convert_to($1::text || ':reply:' || n, 'UTF8')), 'hex'), now() + n * interval '1 second'
     FROM generate_series(1, 55) n
     UNION ALL
     SELECT $1::uuid, $2::uuid, $4::uuid, 'staff', 'note', 'Support note ' || n, 'support', 'fixture',
       encode(sha256(convert_to($1::text || ':note:' || n, 'UTF8')), 'hex'), now() + n * interval '1 second' + interval '500 ms'
     FROM generate_series(1, 55) n`,
    [ticketId, id, customer.id, support.id],
  );
  const mine = `${tickets('customer', id)}/${ticketId}`;
  const first = await customer.get(mine).expect(200);
  expect(first.body.activity).toHaveLength(50);
  expect(first.body.nextCursor).toBe(first.body.activity[49].id);
  const second = await customer.get(mine).query({ after: first.body.nextCursor }).expect(200);
  expect(second.body.nextCursor).toBeNull();
  const all = [...first.body.activity, ...second.body.activity];
  expect(all.map(a => a.body)).toEqual(Array.from({ length: 56 }, (_, n) => 'Entry ' + n));
  expect(JSON.stringify(all)).not.toContain('Support note');
  valid(schemas.customerCard, first.body);
  valid(schemas.customerCard, second.body);

  // A note id is not a valid cursor for the customer and reveals nothing.
  const { rows: [note] } = await f.db.query(
    "SELECT id FROM support.activity WHERE ticket_id = $1 AND kind = 'note' LIMIT 1", [ticketId],
  );
  const probe = await customer.get(mine).query({ after: note.id }).expect(200);
  expect(probe.body.activity).toEqual([]);

  const staffPath = `${tickets('staff', id)}/${ticketId}`;
  const staffFirst = await support.get(staffPath).expect(200);
  expect(staffFirst.body.activity.filter(a => a.kind === 'note')).toHaveLength(24);

  // Escalate to Operations: Operations sees the ticket but not the old support notes.
  await support.post(`${staffPath}/escalate`).send({ queue: 'operations', reason: 'Needs ops', version: 1 }).expect(201);
  const escalated = await customer.get(mine).expect(200);
  expect(escalated.body.ticket.status).toBe('escalated');
  await operations.post(`${staffPath}/note`).send({ message: 'Ops note' }).expect(201);
  const opsPages = [];
  for (let after; ;) {
    const page = await operations.get(staffPath).query(after ? { after } : {}).expect(200);
    opsPages.push(...page.body.activity);
    if (!page.body.nextCursor) break;
    after = page.body.nextCursor;
  }
  expect(opsPages.filter(a => a.kind === 'note').map(a => a.body)).toEqual(['Ops note']);
  expect(opsPages.filter(a => a.kind === 'reply')).toHaveLength(55);
  await operations.get(staffPath).query({ after: note.id }).expect(200).expect(({ body }) => {
    expect(body.activity).toEqual([]);
  });

  // Support keeps its own notes but cannot read the Operations note.
  const supportAll = [];
  for (let after; ;) {
    const page = await support.get(staffPath).query(after ? { after } : {}).expect(200);
    supportAll.push(...page.body.activity);
    if (!page.body.nextCursor) break;
    after = page.body.nextCursor;
  }
  const supportNotes = supportAll.filter(a => a.kind === 'note');
  expect(supportNotes).toHaveLength(55);
  expect(supportNotes.every(n => n.noteQueue === 'support')).toBe(true);

  // Compliance has no access to a ticket outside its queue.
  await compliance.get(staffPath).expect(404);

  // The Operations note does not change what the customer sees, including the visible update time.
  const later = await customer.get(mine).expect(200);
  expect(later.body).toEqual(escalated.body);
  expect(later.text).not.toContain('Ops note');
}, 30000);

it('recovers a lost reply through its receipt and does not duplicate it on retry with the same key', async () => {
  const id = await f.client();
  const customer = await f.account(id);
  const { body: { ticketId } } = await customer.post(tickets('customer', id)).send({
    category: 'other', subject: 'Retry', message: 'Start',
  }).expect(201);
  const mine = `${tickets('customer', id)}/${ticketId}`;
  const key = randomUUID();
  const sent = await customer.post(`${mine}/reply`, key).send({ message: 'Only once' }).expect(201);
  // The client lost the response: look up the receipt by key, then retry with the same key and payload.
  const receipt = await customer.get(`support/customer/clients/${id}/receipt`).set('Idempotency-Key', key).expect(200);
  expect(receipt.body).toMatchObject({ result: 'recorded', ...sent.body });
  expect(receipt.text).not.toContain('Only once');
  await customer.post(`${mine}/reply`, key).send({ message: 'Only once' }).expect(201, sent.body);
  await customer.post(`${mine}/reply`, key).send({ message: 'Different' }).expect(409);
  const view = await customer.get(mine).expect(200);
  expect(view.body.activity.filter(a => a.body === 'Only once')).toHaveLength(1);
  const { rows } = await f.db.query('SELECT 1 FROM support.activity WHERE request_key_hash = $1', [digestToken(key)]);
  expect(rows).toHaveLength(1);
}, 20000);
