import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

// R7. GET /customer/notifications/{notificationId}: one notice in the list's shape.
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
