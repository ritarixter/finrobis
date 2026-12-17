import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomBytes, randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { AuthService } from '../dist/auth/auth.service.js';

// R2. GET /customer/notifications/unread-count uses the list visibility rules across all pages.
let f;

beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

// A customer signed in on two devices: two independent sessions of the same user.
async function person(clientId) {
  const user = await f.identity.createUser('Test user', randomUUID() + '@example.test');
  f.users.push(user.id);
  const password = randomBytes(24).toString('base64url');
  const totp = new TOTP({ secret: new Secret({ size: 20 }) });
  const verified = new Date();
  await f.app.get(AuthService).setCredentials(user.id, 'customer', password, totp.secret.base32,
    { emailAt: verified, phoneAt: verified });
  const membership = await f.identity.addMembership(clientId, user.id);
  const api = () => request(f.app.getHttpServer());
  const device = async timestamp => {
    const { body: { token } } = await api().post('/api/v1/auth/customer/login')
      .send({ email: user.email, password, otp: totp.generate({ timestamp }) }).expect(200);
    return {
      get: path => api().get('/api/v1/' + path).auth(token, { type: 'bearer' }),
      post: path => api().post('/api/v1/' + path).auth(token, { type: 'bearer' }),
    };
  };
  // Each login must use a newer TOTP step. The server accepts one step of drift either way,
  // so the current and the next step both stay valid even if a 30-second boundary passes meanwhile.
  const now = Date.now();
  const phone = await device(now);
  const laptop = await device(now + 30_000);
  return { id: user.id, membership, phone, laptop };
}

const count = async actor => (await actor.get('customer/notifications/unread-count').expect(200)).body.unreadCount;

async function unreadPages(actor) {
  const pages = [];
  for (let after; ;) {
    const { body } = await actor.get('customer/notifications').query({ state: 'unread', ...(after ? { after } : {}) }).expect(200);
    pages.push(body.notifications);
    if (!body.nextCursor) return pages;
    after = body.nextCursor;
  }
}

async function requestDocument(clientId, membershipId) {
  const officer = await f.account(clientId, 'compliance.standard');
  const { body } = await officer.post(`documents/staff/clients/${clientId}/requests`)
    .send({ membershipId, category: 'address', reference: 'fixture' }).expect(200);
  return body.documentRequestId;
}

it('counts every visible unread notice, follows reads from two devices and drops revoked requests for good', async () => {
  const first = await f.client();
  const second = await f.client();
  const owner = await person(first);
  const otherLink = await f.identity.addMembership(second, owner.id);

  // 50 personal security notices (credentials_set from setup plus inserted session_revoked) and 2 document requests.
  const { rows: [{ n: existing }] } = await f.db.query(
    'SELECT count(*)::int AS n FROM notifications.inbox WHERE user_id = $1', [owner.id],
  );
  await f.db.query(
    `INSERT INTO auth.security_events(user_id, audience, event, recorded_at)
     SELECT $1, 'customer', 'session_revoked', now() - n * interval '1 minute' FROM generate_series(1, $2::int) n`,
    [owner.id, 50 - existing],
  );
  const kept = await requestDocument(first, owner.membership.id);
  const revoked = await requestDocument(second, otherLink.id);

  // 52 unread, although the first page only shows 50.
  expect(await count(owner.phone)).toBe(52);
  const pages = await unreadPages(owner.phone);
  expect(pages.map(p => p.length)).toEqual([50, 2]);
  expect(await count(owner.laptop)).toBe(52);

  // Reading the counter changes nothing.
  const { rows: [{ unread }] } = await f.db.query(
    'SELECT count(*)::int AS unread FROM notifications.inbox WHERE user_id = $1 AND read_at IS NULL', [owner.id],
  );
  expect(unread).toBe(52);
  const counter = await owner.phone.get('customer/notifications/unread-count').expect(200);
  expect(counter.body).toEqual({ unreadCount: 52 });
  expect(counter.headers['cache-control']).toBe('no-store');

  // The same notice read from two devices at once: 51, and both see the same first-read time.
  const target = pages.flat().filter(n => n.target === 'security-events').at(-1);
  const [a, b] = await Promise.all([
    owner.phone.post(`customer/notifications/${target.id}/read`).expect(200),
    owner.laptop.post(`customer/notifications/${target.id}/read`).expect(200),
  ]);
  expect(a.body.readAt).toEqual(expect.any(String));
  expect(b.body.readAt).toBe(a.body.readAt);
  expect(await count(owner.phone)).toBe(51);
  expect(await count(owner.laptop)).toBe(51);
  await owner.laptop.post(`customer/notifications/${target.id}/read`).expect(200, a.body);
  expect(await count(owner.phone)).toBe(51);

  // Access to another unread document request ends: 50. Personal events stay.
  await f.identity.endMembership(second, otherLink.id);
  expect(await count(owner.phone)).toBe(50);
  const after = (await unreadPages(owner.phone)).flat();
  expect(after).toHaveLength(50);
  expect(after.some(n => n.reference === revoked)).toBe(false);
  expect(after.some(n => n.reference === kept)).toBe(true);
  expect(after.filter(n => n.target === 'security-events')).toHaveLength(49);

  // A new link to the same client does not bring the old request back.
  await f.identity.addMembership(second, owner.id);
  expect(await count(owner.phone)).toBe(50);
  expect((await unreadPages(owner.phone)).flat().some(n => n.reference === revoked)).toBe(false);
}, 30000);

it('counts only the session user and rejects staff sessions and extra parameters', async () => {
  const id = await f.client();
  const owner = await person(id);
  const stranger = await f.account(await f.client());
  const staff = await f.account(id, 'customer_support.standard');
  const before = await count(stranger);
  await f.db.query(
    `INSERT INTO auth.security_events(user_id, audience, event)
     SELECT $1, 'customer', 'session_revoked' FROM generate_series(1, 3)`, [owner.id],
  );
  expect(await count(stranger)).toBe(before);
  const mine = await count(owner.phone);
  expect(mine).toBeGreaterThanOrEqual(3);
  await owner.phone.get('customer/notifications/unread-count').query({ userId: randomUUID() }).expect(400);
  // Staff sessions and staff-audience security events never appear in the cabinet counter.
  await f.db.query("INSERT INTO auth.security_events(user_id, audience, event) VALUES ($1, 'staff', 'session_revoked')", [owner.id]);
  expect(await count(owner.phone)).toBe(mine);
  const denied = await staff.get('customer/notifications/unread-count');
  expect([401, 403]).toContain(denied.status);
  await request(f.app.getHttpServer()).get('/api/v1/customer/notifications/unread-count').expect(401);
}, 20000);
