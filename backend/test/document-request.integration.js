import { beforeAll, afterAll, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';
import { InspectionWorker } from '../dist/documents/inspection-worker.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

it('reads the current document request within the active client scope', async () => {
  const clientId = await f.client('individual');
  const otherClientId = await f.client();
  const owner = await f.account(clientId);
  const peer = await f.account(clientId);
  const outsider = await f.account(otherClientId);
  const compliance = await f.account(clientId,'compliance.standard');
  const support = await f.account(clientId,'customer_support.standard');
  const customer = 'documents/customer/clients/' + clientId;
  const staff = 'documents/staff/clients/' + clientId;
  const reference = 'private-decision-reference';
  const created = await compliance.post(staff + '/requests')
    .send({ membershipId: owner.membership.id,category: 'address',reference }).expect(200);
  const requestId = created.body.documentRequestId;
  const card = customer + '/requests/' + requestId;

  const notices = await owner.get('customer/notifications').expect(200);
  const notice = notices.body.notifications.find(n => n.template === 'document_requested');
  expect(notice).toMatchObject({ reference: requestId,clientId,readAt: null });
  const list = await owner.get(customer + '/requests').expect(200);
  const response = await owner.get(card).expect(200);
  expect(response.body).toEqual(list.body.requests.find(r => r.id === requestId));
  expect(response.body).toEqual({
    id: requestId,membershipId: owner.membership.id,category: 'address',
    requestedAt: expect.any(String),revision: 0,fileId: null,uploadedAt: null,status: 'requested',
  });
  expect(response.text).not.toContain(reference);
  expect((await owner.get('customer/notifications').expect(200)).body.notifications.find(n => n.id === notice.id).readAt).toBeNull();

  const staffResponse = await compliance.get(staff + '/requests/' + requestId).expect(200);
  expect(staffResponse.body).toEqual(response.body);
  const audit = await f.db.query('SELECT action,record_id FROM api.audit_events WHERE request_id=$1',
    [staffResponse.headers['x-request-id']]);
  expect(audit.rows).toEqual([{ action: 'document.request.read',record_id: requestId }]);
  await request(f.app.getHttpServer()).get('/api/v1/' + card).expect(401);
  await support.get(staff + '/requests/' + requestId).expect(403);
  await outsider.get(card).expect(403);
  await peer.get(card).expect(404);
  await owner.get(customer + '/requests/' + notice.id).expect(404);
  await owner.get(customer + '/requests/not-a-uuid').expect(400);
  await owner.get('documents/customer/clients/not-a-uuid/requests/' + requestId).expect(400);
  await owner.get(card + '?status=requested').expect(400);
  await owner.get(card).send({}).expect(400);
  await owner.get('documents/customer/clients/' + clientId.toUpperCase() + '/requests/' + requestId.toUpperCase()).expect(200,response.body);

  const sample = Buffer.from('%PDF-1.4\n% synthetic fixture\n%%EOF\n');
  const files = card + '/files';
  const upload = revision => owner.post(files).set('X-Document-Revision',String(revision))
    .type('application/octet-stream').send(sample).expect(200);
  const first = await upload(0);
  expect((await owner.get(card).expect(200)).body).toMatchObject({
    revision: 1,fileId: first.body.fileId,uploadedAt: expect.any(String),status: 'quarantined',
  });
  const inspect = (outcome, fileId) => new InspectionWorker(f.db,f.config.documents,
    { inspect: async () => ({ engine: 'test-only',outcome }) }).next(fileId);
  expect((await inspect('clean',first.body.fileId)).result).toBe('clean');
  expect((await owner.get(card).expect(200)).body.status).toBe('clean');
  const second = await upload(1);
  expect((await inspect('blocked',second.body.fileId)).result).toBe('blocked');
  const blocked = await owner.get(card).expect(200);
  expect(blocked.body).toMatchObject({ revision: 2,fileId: second.body.fileId,status: 'blocked' });
  expect(blocked.body).toEqual((await owner.get(customer + '/requests').expect(200)).body.requests.find(r => r.id === requestId));

  await f.identity.endMembership(clientId,owner.membership.id);
  await owner.get(card).expect(403);
  await f.identity.addMembership(clientId,owner.id);
  await owner.get(card).expect(404);
},20000);
