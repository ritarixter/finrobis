import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { cabinet } from './cabinet-fixture.js';

// R3. GET /customer/notifications?state=unread&from=…&to=… limits the list by createdAt (UTC, [from, to)).
let f;

beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

const day = { from: '2026-12-21T00:00:00Z', to: '2026-12-22T00:00:00Z' };
const list = (actor, query) => actor.get('customer/notifications').query(query);
const count = async actor => (await actor.get('customer/notifications/unread-count').expect(200)).body.unreadCount;

// Gives the user's notices exactly these creation times: the setup notice first, then new security notices.
async function notices(userId, times) {
  const { rows: [{ n }] } = await f.db.query('SELECT count(*)::int AS n FROM notifications.inbox WHERE user_id=$1', [userId]);
  await f.db.query(
    `INSERT INTO auth.security_events(user_id, audience, event)
     SELECT $1, 'customer', 'session_revoked' FROM generate_series(1, $2::int)`, [userId, times.length - n],
  );
  const { rows } = await f.db.query(
    `WITH ordered AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS k FROM notifications.inbox WHERE user_id=$1)
     UPDATE notifications.inbox i SET created_at = t.at
     FROM ordered o JOIN unnest($2::timestamptz[]) WITH ORDINALITY AS t(at, k) ON t.k = o.k
     WHERE i.id = o.id RETURNING i.id, i.created_at`, [userId, times],
  );
  return rows.sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1)).map(r => r.id);
}

it('returns the unread notices of one UTC day while the counter keeps counting everything', async () => {
  const id = await f.client();
  const owner = await f.account(id);
  const inside = ['2026-12-21T00:00:00.000Z', '2026-12-21T12:00:00.000Z', '2026-12-21T23:59:59.999Z'];
  const edges = ['2026-12-22T00:00:00.000Z', '2026-12-20T23:59:59.999Z'];
  const older = Array.from({ length: 47 }, (_, k) => new Date(Date.UTC(2026, 11, 19) - k * 60_000).toISOString());
  const ids = await notices(owner.id, [...older, ...edges, ...inside]);
  expect(await count(owner)).toBe(52);

  const yesterday = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(yesterday.body.notifications.map(n => n.createdAt)).toEqual(inside.toReversed());
  expect(yesterday.body.nextCursor).toBeNull();
  // Viewing the list leaves everything unread.
  expect(await count(owner)).toBe(52);

  // Only one boundary given.
  const since = await list(owner, { state: 'unread', from: day.from }).expect(200);
  expect(since.body.notifications.map(n => n.createdAt)).toEqual(['2026-12-22T00:00:00.000Z', ...inside.toReversed()]);
  const until = await list(owner, { state: 'unread', to: day.from }).expect(200);
  expect(until.body.notifications).toHaveLength(48);
  expect(until.body.notifications[0].createdAt).toBe('2026-12-20T23:59:59.999Z');

  // Invalid periods.
  for (const query of [
    { from: day.to, to: day.from }, { from: day.from, to: day.from },
    { from: '2026-12-21' }, { to: '2026-12-21T00:00:00+03:00' }, { from: '2026-02-30T00:00:00Z' },
  ]) await list(owner, query).expect(400);

  // Read one notice of that day: 2 unread in the day, 51 overall.
  const target = yesterday.body.notifications[1];
  await owner.post(`customer/notifications/${target.id}/read`).expect(200);
  const after = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(after.body.notifications.map(n => n.id)).toEqual(yesterday.body.notifications.filter(n => n.id !== target.id).map(n => n.id));
  expect(await count(owner)).toBe(51);
  expect((await list(owner, { state: 'read', ...day }).expect(200)).body.notifications.map(n => n.id)).toEqual([target.id]);
  expect((await list(owner, day).expect(200)).body.notifications).toHaveLength(3);
  // The old call without dates still works.
  const plain = await list(owner, { state: 'unread' }).expect(200);
  expect(plain.body.notifications).toHaveLength(50);
  expect(ids).toHaveLength(52);
}, 30000);

it('pages notices with the same time without gaps and keeps the cursor after its notice is read', async () => {
  const id = await f.client();
  const owner = await f.account(id);
  const stranger = await f.account(await f.client());
  const same = Array(60).fill('2026-12-21T10:00:00.000Z');
  const ids = await notices(owner.id, ['2026-12-20T10:00:00.000Z', ...same.slice(1), '2026-12-22T10:00:00.000Z']);
  const expected = ids.slice(1, 60);

  const first = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(first.body.notifications).toHaveLength(50);
  expect(first.body.nextCursor).toBe(first.body.notifications[49].id);
  // The user reads the last notice of the first page before opening the next one.
  await owner.post(`customer/notifications/${first.body.nextCursor}/read`).expect(200);
  const second = await list(owner, { state: 'unread', ...day, after: first.body.nextCursor }).expect(200);
  expect(second.body.nextCursor).toBeNull();
  expect([...first.body.notifications, ...second.body.notifications].map(n => n.id)).toEqual(expected);
  expect(second.body.notifications).toHaveLength(9);

  // A cursor that belongs to someone else opens nothing.
  const [foreign] = await notices(stranger.id, ['2026-12-21T10:00:00.000Z']);
  expect((await list(owner, { ...day, after: foreign }).expect(200)).body.notifications).toEqual([]);
}, 30000);

it('drops a document request from the period once access ends, and does not bring it back on a new link', async () => {
  const id = await f.client();
  const owner = await f.account(id);
  const officer = await f.account(id, 'compliance.standard');
  await notices(owner.id, ['2026-12-21T08:00:00.000Z']);
  const { body } = await officer.post(`documents/staff/clients/${id}/requests`)
    .send({ membershipId: owner.membership.id, category: 'address', reference: 'fixture' }).expect(200);
  await f.db.query("UPDATE notifications.inbox SET created_at='2026-12-21T09:00:00Z' WHERE document_request_id=$1", [body.documentRequestId]);

  const before = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(before.body.notifications.map(n => n.target)).toEqual(['document-requests', 'security-events']);
  expect(await count(owner)).toBe(2);

  await f.identity.endMembership(id, owner.membership.id);
  const ended = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(ended.body.notifications.map(n => n.target)).toEqual(['security-events']);
  expect(await count(owner)).toBe(1);

  await f.identity.addMembership(id, owner.id);
  const relinked = await list(owner, { state: 'unread', ...day }).expect(200);
  expect(relinked.body.notifications.some(n => n.reference === body.documentRequestId)).toBe(false);
  expect(await count(owner)).toBe(1);
}, 30000);
