import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

// R7. GET /customer/notifications/{notificationId}: one notice in the list's shape.
// R8. GET /customer/notifications?target=document-requests|security-events.
let f;
let openapi;

beforeAll(async () => {
  f = await cabinet();
  openapi = (await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200)).body;
});
afterAll(async () => { await f?.close(); });

const list = (actor, query = {}) => actor.get('customer/notifications').query(query);
const count = async actor => (await actor.get('customer/notifications/unread-count').expect(200)).body.unreadCount;
const card = (actor, id) => actor.get('customer/notifications/' + id);

async function requestDocument(staff, clientId, membershipId, category) {
  const { body } = await staff.post(`documents/staff/clients/${clientId}/requests`)
    .send({ membershipId, category, reference: 'r7-' + category }).expect(200);
  return body.documentRequestId;
}

// Adds security notices so that the user has `total` of them, created a minute apart before `start`.
async function securityNotices(userId, total, start) {
  const { rows: [{ n }] } = await f.db.query(
    'SELECT count(*)::int AS n FROM notifications.inbox WHERE user_id=$1 AND security_event_id IS NOT NULL', [userId]);
  await f.db.query(
    `INSERT INTO auth.security_events(user_id, audience, event)
     SELECT $1, 'customer', 'session_revoked' FROM generate_series(1, $2::int)`, [userId, total - n],
  );
  await f.db.query(
    `WITH ordered AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS k
                      FROM notifications.inbox WHERE user_id=$1 AND security_event_id IS NOT NULL)
     UPDATE notifications.inbox i SET created_at = $2::timestamptz - o.k * interval '1 minute'
     FROM ordered o WHERE i.id = o.id`, [userId, start],
  );
}

async function walk(actor, query) {
  const pages = [];
  for (let after; ;) {
    const { body } = await list(actor, { ...query, ...(after ? { after } : {}) }).expect(200);
    pages.push(body.notifications);
    if (!body.nextCursor) return pages;
    after = body.nextCursor;
  }
}

it('describes the card in Swagger with the list item schema and keeps unread-count static', () => {
  const detail = openapi.paths['/api/v1/customer/notifications/{notificationId}'].get;
  const item = openapi.paths['/api/v1/customer/notifications'].get.responses['200'].content['application/json']
    .schema.properties.notifications.items;
  expect(detail.responses['200'].content['application/json'].schema).toEqual(item);
  expect(openapi.paths['/api/v1/customer/notifications/unread-count'].get).toBeDefined();
});

it('opens one visible notice without marking it read, and hides a document notice when the link ends', async () => {
  const clientId = await f.client('individual');
  const owner = await f.account(clientId);
  const outsider = await f.account(await f.client());
  const compliance = await f.account(clientId, 'compliance.standard');
  const requestId = await requestDocument(compliance, clientId, owner.membership.id, 'address');

  const { body: { notifications } } = await list(owner).expect(200);
  const documentNotice = notifications.find(n => n.template === 'document_requested');
  const securityNotice = notifications.find(n => n.target === 'security-events');
  expect(documentNotice).toMatchObject({ reference: requestId, clientId, readAt: null, target: 'document-requests' });

  // unread-count is still a static route next to the dynamic one.
  const before = await count(owner);
  expect(before).toBe(notifications.filter(n => n.readAt === null).length);
  for (const notice of [documentNotice, securityNotice]) {
    const first = await card(owner, notice.id).expect(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body).toEqual(notice);
    expect((await card(owner, notice.id.toUpperCase()).expect(200)).body).toEqual(notice);
  }
  // Two openings of each card change nothing.
  expect(await count(owner)).toBe(before);
  expect((await list(owner).expect(200)).body.notifications).toEqual(notifications);
  // After it is read, the card shows the same readAt as the list.
  const read = await owner.post(`customer/notifications/${securityNotice.id}/read`).expect(200);
  expect((await card(owner, securityNotice.id).expect(200)).body).toEqual(read.body);
  expect(await count(owner)).toBe(before - 1);

  // Someone else's, unknown or malformed ids.
  await card(outsider, documentNotice.id).expect(404);
  await card(outsider, securityNotice.id).expect(404);
  await card(owner, randomUUID()).expect(404);
  await card(owner, 'not-a-uuid').expect(400);
  await card(owner, documentNotice.id).query({ state: 'unread' }).expect(400);
  await card(compliance, documentNotice.id).expect(401);
  await request(f.app.getHttpServer()).get('/api/v1/customer/notifications/' + documentNotice.id).expect(401);

  // The link ends: the document notice leaves the card and the list; a new link does not bring it back.
  await f.identity.endMembership(clientId, owner.membership.id);
  await card(owner, documentNotice.id).expect(404);
  await f.identity.addMembership(clientId, owner.id);
  await card(owner, documentNotice.id).expect(404);
  expect((await list(owner).expect(200)).body.notifications.map(n => n.id)).not.toContain(documentNotice.id);
  expect((await card(owner, securityNotice.id).expect(200)).body).toEqual(read.body);
}, 30000);

it('filters by target across pages, with state and period, while the counter ignores the filter', async () => {
  const clientId = await f.client('individual');
  const owner = await f.account(clientId);
  const compliance = await f.account(clientId, 'compliance.standard');
  await securityNotices(owner.id, 52, '2026-12-20T12:00:00Z');
  // Three document notices placed between the security ones.
  for (const category of ['identity', 'address', 'tax']) await requestDocument(compliance, clientId, owner.membership.id, category);
  await f.db.query(
    `WITH ordered AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS k
                      FROM notifications.inbox WHERE user_id=$1 AND document_request_id IS NOT NULL)
     UPDATE notifications.inbox i SET created_at = '2026-12-20T11:40:30Z'::timestamptz - o.k * interval '10 minutes'
     FROM ordered o WHERE i.id = o.id`, [owner.id],
  );
  expect(await count(owner)).toBe(55);

  const all = (await walk(owner, {})).flat();
  expect(all).toHaveLength(55);
  const security = all.filter(n => n.target === 'security-events');
  const documents = all.filter(n => n.target === 'document-requests');
  expect(security).toHaveLength(52);

  // 52 security notices: pages of 50 and 2, newest first, nothing of the other kind.
  const pages = await walk(owner, { target: 'security-events' });
  expect(pages.map(p => p.length)).toEqual([50, 2]);
  expect(pages.flat()).toEqual(security);
  const docs = await walk(owner, { target: 'document-requests' });
  expect(docs).toEqual([documents]);
  expect(docs[0]).toHaveLength(3);

  // Read the last notice of the first page, then continue from it: no notice is skipped.
  const last = pages[0][49];
  await owner.post(`customer/notifications/${last.id}/read`).expect(200);
  expect(await count(owner)).toBe(54);
  const next = await list(owner, { target: 'security-events', after: last.id }).expect(200);
  expect(next.body).toEqual({ notifications: pages[1], nextCursor: null });
  const unread = await walk(owner, { target: 'security-events', state: 'unread' });
  expect(unread.map(p => p.length)).toEqual([50, 1]);
  expect(unread.flat().map(n => n.id)).toEqual(security.filter(n => n.id !== last.id).map(n => n.id));
  const afterRead = await list(owner, { target: 'security-events', state: 'unread', after: last.id }).expect(200);
  expect(afterRead.body.notifications.map(n => n.id)).toEqual(pages[1].map(n => n.id));
  expect((await list(owner, { target: 'security-events', state: 'read' }).expect(200)).body.notifications.map(n => n.id)).toEqual([last.id]);
  expect((await list(owner, { target: 'document-requests', state: 'read' }).expect(200)).body).toEqual({ notifications: [], nextCursor: null });

  // Period combines with the target.
  const window = { from: '2026-12-20T11:00:00Z', to: '2026-12-20T11:30:00Z' };
  const inWindow = n => n.createdAt >= '2026-12-20T11:00:00.000Z' && n.createdAt < '2026-12-20T11:30:00.000Z';
  expect((await list(owner, { target: 'document-requests', ...window }).expect(200)).body.notifications)
    .toEqual(documents.filter(inWindow));
  expect((await list(owner, { target: 'security-events', ...window }).expect(200)).body.notifications.map(n => n.id))
    .toEqual(security.filter(inWindow).map(n => n.id));
  expect(documents.filter(inWindow)).toHaveLength(2);

  // Unknown values give 400; the counter does not accept a filter.
  for (const target of ['documents', 'Security-events', '']) await list(owner, { target }).expect(400);
  await owner.get('customer/notifications/unread-count').query({ target: 'security-events' }).expect(400);
  expect(await count(owner)).toBe(54);
  const param = openapi.paths['/api/v1/customer/notifications'].get.parameters.find(p => p.name === 'target');
  expect(param).toMatchObject({ in: 'query', required: false, schema: { enum: ['document-requests', 'security-events'] } });
}, 60000);
