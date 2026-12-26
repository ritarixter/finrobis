import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it } from '@jest/globals';
import request from 'supertest';
import { AgreementsService } from '../dist/agreements/agreements.service.js';
import { cabinet } from './cabinet-fixture.js';

let f;
const memberships = [];
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => {
  if (!f) return;
  try {
    await f.db.query(`DELETE FROM agreements.acceptances WHERE document_id IN (
      SELECT id FROM agreements.documents WHERE membership_id=ANY($1::uuid[])
    )`,[memberships]);
    await f.db.query('DELETE FROM agreements.documents WHERE membership_id=ANY($1::uuid[])',[memberships]);
  } finally {
    await f.close();
  }
});

it('reads the original acceptance of an older version only for its representative', async () => {
  const id = await f.client('individual');
  const owner = await f.account(id);
  memberships.push(owner.membership.id);
  const peer = await f.account(id);
  memberships.push(peer.membership.id);
  const staff = await f.account(id,'operations.standard');
  const otherId = await f.client('individual');
  const other = await f.account(otherId);
  memberships.push(other.membership.id);
  const agreements = f.app.get(AgreementsService);
  const draft = { membershipId: owner.membership.id,code: 'terms',category: 'terms',version: '1',locale: 'ru',
    title: 'Test terms',content: 'First version',approvalReference: 'test-approval' };
  const first = await agreements.issue(draft);
  const path = 'customer/clients/' + id + '/agreements/';
  const accepted = await owner.post(path + first.id + '/accept')
    .send({ accepted: true,version: '1',sha256: first.sha256 }).expect(200);
  expect(accepted.body).toEqual({
    documentId: first.id,version: '1',sha256: first.sha256,
    requestId: accepted.headers['x-request-id'],acceptedAt: expect.any(String),
  });
  const second = await agreements.issue({ ...draft,version: '2',content: 'Second version',replaces: first.id });
  const foreign = await agreements.issue({ ...draft,membershipId: other.membership.id });
  await other.post('customer/clients/' + otherId + '/agreements/' + foreign.id + '/accept')
    .send({ accepted: true,version: '1',sha256: foreign.sha256 }).expect(200);

  const count = async () => (await f.db.query(
    'SELECT count(*)::integer AS count FROM agreements.acceptances WHERE document_id=$1',[first.id],
  )).rows[0].count;
  expect(await count()).toBe(1);
  const proof = await owner.get(path + first.id + '/acceptance').expect(200);
  expect(proof.body).toEqual(accepted.body);
  expect(proof.headers['x-request-id']).not.toBe(accepted.body.requestId);
  expect(proof.headers['x-request-id']).toEqual(expect.any(String));
  const repeated = await owner.get(path + first.id + '/acceptance').expect(200);
  expect(repeated.body).toEqual(accepted.body);
  expect(repeated.headers['x-request-id']).not.toBe(proof.headers['x-request-id']);
  expect(await count()).toBe(1);

  await owner.get(path + second.id + '/acceptance').expect(404);
  await owner.get(path + foreign.id + '/acceptance').expect(404);
  await owner.get(path + randomUUID() + '/acceptance').expect(404);
  await peer.get(path + first.id + '/acceptance').expect(404);
  await owner.get(path + 'not-a-uuid/acceptance').expect(400);
  await owner.get('customer/clients/not-a-uuid/agreements/' + first.id + '/acceptance').expect(400);
  await request(f.app.getHttpServer()).get('/api/v1/' + path + first.id + '/acceptance').expect(401);
  await staff.get(path + first.id + '/acceptance').expect(401);

  const { body: contract } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const base = '/api/v1/customer/clients/{clientId}/agreements/{documentId}';
  const operation = contract.paths[base + '/acceptance'].get;
  expect(operation.responses['200'].content['application/json'].schema)
    .toEqual(contract.paths[base + '/accept'].post.responses['200'].content['application/json'].schema);
  expect(operation.responses['200'].headers).toHaveProperty('X-Request-Id');

  await f.identity.endMembership(id,owner.membership.id);
  await owner.get(path + first.id + '/acceptance').expect(403);
},20000);
