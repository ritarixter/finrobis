import { beforeAll, afterAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

const history = 'auth/customer/security-events';
const staffHistory = 'auth/staff/security-events';

it('opens the exact security event without reading the notice or exposing other actors', async () => {
  const client = await f.client('individual');
  const user = await f.account(client);
  const other = await f.account(client);
  const staff = await f.account(client, 'compliance.standard');
  const inbox = 'customer/notifications';
  const notice = (await user.get(inbox).expect(200)).body.notifications
    .find(n => n.target === 'security-events' && n.template === 'credentials_set');
  expect(notice.readAt).toBeNull();
  const path = history + '/' + notice.reference;
  const detail = await user.get(path).expect(200);
  expect(detail.headers['cache-control']).toBe('no-store');
  expect(Object.keys(detail.body).sort()).toEqual(['event','id','recordedAt','requestId','sessionId']);
  const list = await user.get(history).expect(200);
  expect(detail.body).toEqual(list.body.events.find(e => e.id === notice.reference));
  expect((await user.get(inbox).expect(200)).body.notifications.find(n => n.id === notice.id).readAt).toBeNull();
  await request(f.app.getHttpServer()).get('/api/v1/' + path).expect(401);
  await user.get(history + '/wrong').expect(400);
  await user.get(path + '?userId=' + other.id).expect(400);
  await user.get(path + '?from=2001-01-01T00:00:00Z').expect(400);
  const denied = await other.get(path).expect(404);
  const absent = await other.get(history + '/' + randomUUID()).expect(404);
  expect(denied.body).toEqual({ ...absent.body, requestId: denied.body.requestId });
  await user.get(staffHistory + '/' + notice.reference).expect(401);
  const entry = (await staff.get(staffHistory).expect(200)).body.events[0];
  await staff.get(staffHistory + '/' + entry.id).expect(200, entry);
  const { rows: [hidden] } = await f.db.query(
    "INSERT INTO auth.security_events(user_id,audience,event) VALUES ($1,'staff','logout') RETURNING id", [user.id]);
  await user.get(history + '/' + hidden.id).expect(404);
  expect((await user.get(history).expect(200)).body.events.some(e => e.id === hidden.id)).toBe(false);
});

it('pages equal timestamps by UUID within [from,to) and preserves cursor-only requests', async () => {
  const client = await f.client('individual');
  const user = await f.account(client);
  const other = await f.account(client);
  const from = '2001-12-14T00:00:00Z';
  const to = '2001-12-15T00:00:00Z';
  const { rows } = await f.db.query(
    `WITH inserted AS (
       INSERT INTO auth.security_events(user_id,audience,event,recorded_at)
       SELECT $1,'customer','logout', CASE WHEN n=0 THEN $2::timestamptz - interval '1 ms'
         WHEN n=53 THEN $3::timestamptz ELSE $2::timestamptz END
       FROM generate_series(0,53) n RETURNING id, recorded_at
     ) SELECT id FROM inserted ORDER BY recorded_at DESC,id DESC`, [user.id,from,to]);
  const ids = rows.map(r => r.id);
  const page = async filters => (await user.get(history).query(filters).expect(200)).body;
  const first = await page({ from, to });
  expect(first.events).toHaveLength(50);
  expect(first.nextCursor).toBe(ids[50]);
  const last = await page({ from, to, after: first.nextCursor });
  expect(last.events).toHaveLength(2);
  expect(last.nextCursor).toBeNull();
  expect([...first.events,...last.events].map(e => e.id)).toEqual(ids.slice(1,53));
  await user.get(history + '/' + ids[52]).expect(200,last.events[1]);
  expect((await page({ after: ids[50] })).events.map(e => e.id)).toEqual(ids.slice(51));
  expect((await page({ from, after: ids[50] })).events.map(e => e.id)).toEqual(ids.slice(51,53));
  expect((await page({ to })).events).toEqual(first.events);
  const foreign = (await other.get(history).expect(200)).body.events[0].id;
  expect(await page({ after: foreign })).toEqual({ events: [], nextCursor: null });
  for (const query of [{from:to,to:from},{from,to:from},{from:'2001-02-29T00:00:00Z'},{to:'bad'}]) {
    await user.get(history).query(query).expect(400);
  }
});

it('keeps the Swagger item and detail schema identical', async () => {
  const spec = (await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200)).body;
  const path = '/api/v1/auth/{audience}/security-events';
  const list = spec.paths[path].get;
  const detail = spec.paths[path + '/{eventId}'].get;
  const schema = op => op.responses['200'].content['application/json'].schema;
  expect(schema(detail)).toEqual(schema(list).properties.events.items);
  expect(list.parameters.filter(p => p.in === 'query').map(p => p.name).sort()).toEqual(['after','from','to']);
  expect(detail.parameters).toContainEqual(expect.objectContaining({ name:'eventId',in:'path',required:true }));
});
