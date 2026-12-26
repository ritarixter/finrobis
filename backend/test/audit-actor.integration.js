import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { cabinet } from './cabinet-fixture.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

it('scopes audit pages to the actor, client, other filters and active grant', async () => {
  const client = await f.client('individual');
  const other = await f.client('individual');
  const auditor = await f.account(client, 'audit_read_only.standard');
  const actorId = (await f.account(client)).id;
  const recordId = randomUUID();
  const path = 'backoffice/clients/' + client + '/audit';
  const read = query => auditor.get(path).query(query).expect(200).then(r => r.body);
  const period = { from: '2001-01-01T00:00:00Z', to: '2001-01-02T00:00:00Z' };
  async function seed(id, author, count) {
    const { rows } = await f.db.query(
      `INSERT INTO api.audit_events(client_id,actor_id,record_id,request_id,audience,action,result,recorded_at)
       SELECT $1,$2,$3,gen_random_uuid(),'customer','fixture','success','2001-01-01T01:00:00Z'
       FROM generate_series(1,$4::int) RETURNING id,request_id`, [id,author,recordId,count]);
    return rows;
  }
  const rows = await seed(client, actorId, 52);
  const [different] = await seed(client, randomUUID(), 1);
  const [foreign] = await seed(other, actorId, 1);
  const query = { ...period, actorId, recordId };
  const first = await read(query);
  expect(first.events).toHaveLength(50);
  expect(first.nextCursor).toBe(first.events[49].id);
  const second = await read({ ...query, after: first.nextCursor });
  expect(second.nextCursor).toBeNull();
  expect([...first.events,...second.events].map(e => e.id)).toEqual(rows.map(r => r.id).sort().reverse());
  const all = await read(period);
  expect((await read({ ...period, after: all.nextCursor })).events).toHaveLength(3);
  expect((await read({ ...query, requestId: rows[0].request_id })).events).toMatchObject([{ id: rows[0].id, actorId }]);
  for (const filter of [{ actorId: randomUUID() }, { recordId: randomUUID() },
    { after: different.id }, { after: foreign.id }, { from: '2001-01-01T02:00:00Z' }]) {
    expect(await read({ ...query, ...filter })).toEqual({ events: [], nextCursor: null });
  }
  await auditor.get(path).query({ actorId: 'invalid' }).expect(400);
  await auditor.get('backoffice/clients/' + other + '/audit').query({ actorId }).expect(403);
  await f.db.query(
    `UPDATE auth.staff_profile_grants SET revoked_at=now(),revoked_by=$2,revoke_reason='test',revoke_reference='test'
     WHERE id=$1`, [auditor.grantId,auditor.id]);
  await auditor.get(path).query(query).expect(403);
});
