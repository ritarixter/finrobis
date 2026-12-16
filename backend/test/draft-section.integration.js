import { beforeAll, afterAll, expect, it } from '@jest/globals';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

it('recovers only identity after a stale edit', async () => {
  const id = await f.client('individual');
  const owner = await f.account(id);
  const peer = await f.account(id);
  const staff = await f.account(id,'operations.standard');
  const path = 'customer/clients/' + id + '/onboarding/draft';
  const identity = path + '/sections/identity';
  const { body: contract } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const base = '/api/v1/customer/clients/{clientId}/onboarding/draft';
  const operation = contract.paths[base + '/sections/{section}'].get;
  expect(operation.responses['200'].content['application/json'].schema)
    .toEqual(contract.paths[base].get.responses['200'].content['application/json'].schema.properties.sections.items);
  expect(operation.parameters).toContainEqual(expect.objectContaining({
    name: 'section',in: 'path',required: true,
    schema: expect.objectContaining({ enum: ['identity','company','tax','activity','ownership'] }),
  }));
  for (const status of ['400','403','404','503']) expect(operation.responses).toHaveProperty(status);
  await owner.get(identity).expect(404);
  await owner.get(path + '/sections/unknown').expect(400);
  await owner.get(path + '/sections/company').expect(400);
  await owner.get('customer/clients/not-a-uuid/onboarding/draft/sections/identity').expect(400);
  await request(f.app.getHttpServer()).get('/api/v1/' + identity).expect(401);
  await staff.get(identity).expect(401);

  await owner.post(path).send({ section: 'identity',revision: 0,values: { firstName: 'Initial' } }).expect(200);
  await owner.post(path).send({ section: 'tax',revision: 0,
    values: { residences: [{ country: 'CH',taxId: 'private' }] } }).expect(200);
  const [tabA,tabB] = await Promise.all([owner.get(identity).expect(200),owner.get(identity).expect(200)]);
  expect(tabA.body).toEqual({ section: 'identity',revision: 1,savedAt: expect.any(String),values: { firstName: 'Initial' } });
  expect(tabB.body).toEqual(tabA.body);
  const saved = await owner.post(path).send({ section: 'identity',revision: tabA.body.revision,
    values: { firstName: 'Updated' } }).expect(200);
  await owner.post(path).send({ section: 'identity',revision: tabB.body.revision,
    values: { firstName: 'Stale' } }).expect(409);

  const result = await owner.get(identity).expect(200);
  expect(result.body).toEqual({ section: 'identity',revision: 2,savedAt: saved.body.savedAt,values: { firstName: 'Updated' } });
  expect(result.body).toEqual((await owner.get(path).expect(200)).body.sections.find(s => s.section === 'identity'));
  await peer.get(identity).expect(404);

  const keys = f.config.onboarding.keys;
  const keyId = f.config.onboarding.active;
  const key = keys.get(keyId);
  keys.delete(keyId);
  try {
    await owner.get(identity).expect(503);
  } finally {
    keys.set(keyId,key);
  }
  const { rows: [tax] } = await f.db.query(
    "UPDATE onboarding.draft_revisions SET key_id=$1 WHERE membership_id=$2 AND section='tax' RETURNING id,key_id",
    ['unavailable-test-key',owner.membership.id],
  );
  try {
    await owner.get(path + '/sections/tax').expect(503);
    expect((await owner.get(identity).expect(200)).body).toEqual(result.body);
  } finally {
    await f.db.query('UPDATE onboarding.draft_revisions SET key_id=$1 WHERE id=$2',[keyId,tax.id]);
  }
  await f.db.query("UPDATE client_identity.clients SET lifecycle_status='active' WHERE id=$1",[id]);
  await owner.get(identity).expect(403);
  await f.db.query("UPDATE client_identity.clients SET lifecycle_status='onboarding' WHERE id=$1",[id]);
  await f.identity.endMembership(id,owner.membership.id);
  await owner.get(identity).expect(403);
},20000);

it('keeps a company draft private after changing its representative', async () => {
  const id = await f.client('business');
  const previous = await f.account(id);
  const client = 'customer/clients/' + id;
  const path = client + '/onboarding/draft';
  const company = path + '/sections/company';
  const values = { legalName: 'Test Company',incorporationCountry: 'CH' };
  const saved = await previous.post(path).send({ section: 'company',revision: 0,values }).expect(200);
  expect((await previous.get(company).expect(200)).body)
    .toEqual({ section: 'company',revision: 1,savedAt: saved.body.savedAt,values });
  await previous.get(path + '/sections/identity').expect(400);
  expect((await previous.get(client).expect(200)).body.lifecycleStatus).toBe('onboarding');
  await f.identity.endMembership(id,previous.membership.id);
  const replacement = await f.account(id);
  await replacement.get(company).expect(404);
  await previous.get(company).expect(403);
},20000);
