import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it } from '@jest/globals';
import request from 'supertest';
import { cabinet } from './cabinet-fixture.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

const empty = names => ({ sections: names.map(section => ({ section,revision: 0,savedAt: null })) });

it('returns only ordered metadata for the current individual representative', async () => {
  const id = await f.client('individual');
  const owner = await f.account(id);
  const peer = await f.account(id);
  const staff = await f.account(id,'operations.standard');
  const path = 'customer/clients/' + id + '/onboarding/draft';
  const summary = path + '/summary';
  const names = ['identity','tax','activity'];
  expect((await owner.get(summary).expect(200)).body).toEqual(empty(names));
  await owner.get('customer/clients/not-a-uuid/onboarding/draft/summary').expect(400);
  await request(f.app.getHttpServer()).get('/api/v1/' + summary).expect(401);
  await staff.get(summary).expect(401);

  const { body: contract } = await request(f.app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
  const schema = contract.paths['/api/v1/customer/clients/{clientId}/onboarding/draft/summary']
    .get.responses['200'].content['application/json'].schema;
  expect(schema).toEqual({
    type: 'object',additionalProperties: false,required: ['sections'],properties: {
      sections: { type: 'array',maxItems: 4,items: {
        type: 'object',additionalProperties: false,required: ['section','revision','savedAt'],properties: {
          section: { type: 'string',enum: ['identity','company','tax','activity','ownership'] },
          revision: { type: 'integer',minimum: 0 },savedAt: { type: 'string',format: 'date-time',nullable: true },
        },
      } },
    },
  });

  await owner.post(path).send({ section: 'identity',revision: 0,values: { firstName: 'PrivateFirstName' } }).expect(200);
  const saved = await owner.post(path).send({
    section: 'identity',revision: 1,values: { firstName: 'UpdatedPrivateName' },
  }).expect(200);
  const keys = f.config.onboarding.keys;
  const keyId = f.config.onboarding.active;
  const key = keys.get(keyId);
  keys.delete(keyId);
  try {
    const result = await owner.get(summary).expect(200);
    expect(result.body).toEqual({ sections: [
      { section: 'identity',revision: 2,savedAt: saved.body.savedAt },
      { section: 'tax',revision: 0,savedAt: null },
      { section: 'activity',revision: 0,savedAt: null },
    ] });
    expect(result.text).not.toContain('values');
    expect(result.text).not.toContain('PrivateFirstName');
    expect(result.text).not.toContain('UpdatedPrivateName');
  } finally {
    keys.set(keyId,key);
  }
  expect((await peer.get(summary).expect(200)).body).toEqual(empty(names));
  await f.db.query("UPDATE client_identity.clients SET lifecycle_status='active' WHERE id=$1",[id]);
  await owner.get(summary).expect(403);
  await f.db.query("UPDATE client_identity.clients SET lifecycle_status='onboarding' WHERE id=$1",[id]);
  await f.identity.endMembership(id,owner.membership.id);
  await owner.get(summary).expect(403);
},20000);

it('isolates company summary metadata when the representative changes', async () => {
  const id = await f.client('business');
  const previous = await f.account(id);
  const path = 'customer/clients/' + id + '/onboarding/draft';
  const summary = path + '/summary';
  const names = ['company','tax','activity','ownership'];
  expect((await previous.get(summary).expect(200)).body).toEqual(empty(names));

  const company = await previous.post(path).send({
    section: 'company',revision: 0,values: { legalName: 'PrivateCompanyName' },
  }).expect(200);
  const tax = await previous.post(path).send({
    section: 'tax',revision: 0,values: { residences: [{ country: 'CH',taxId: 'PrivateTaxNumber' }] },
  }).expect(200);
  const partyId = randomUUID();
  const ownership = await previous.post(path).send({ section: 'ownership',revision: 0,values: {
    people: [{ partyId,roles: ['beneficial_owner'],firstName: 'PrivateOwnerName' }],
    interests: [{ ownerId: partyId,sharePercent: '73.42' }],
  } }).expect(200);
  const result = await previous.get(summary).expect(200);
  expect(result.body).toEqual({ sections: [
    { section: 'company',revision: 1,savedAt: company.body.savedAt },
    { section: 'tax',revision: 1,savedAt: tax.body.savedAt },
    { section: 'activity',revision: 0,savedAt: null },
    { section: 'ownership',revision: 1,savedAt: ownership.body.savedAt },
  ] });
  for (const secret of ['values','PrivateCompanyName','PrivateTaxNumber','PrivateOwnerName','73.42']) {
    expect(result.text).not.toContain(secret);
  }
  await f.identity.endMembership(id,previous.membership.id);
  const replacement = await f.account(id);
  expect((await replacement.get(summary).expect(200)).body).toEqual(empty(names));
  await previous.get(summary).expect(403);
},20000);
