import { beforeAll, afterAll, expect, it } from '@jest/globals';
import { randomUUID,randomBytes } from 'node:crypto';
import { rotate } from '../dist/key-management/rotate.js';
import { keyRing } from '../dist/key-management/envelope.js';
import { readTotp,totpKeyId } from '../dist/key-management/totp.js';
import { cabinet } from './cabinet-fixture.js';
import { InspectionWorker } from '../dist/documents/inspection-worker.js';

let f;
beforeAll(async () => { f = await cabinet(); });
afterAll(async () => { await f?.close(); });

it('scopes representatives and manager history and never changes access as a side effect', async () => {
  const id = await f.client();
  const other = await f.client();
  const member = await f.account(id);
  const ops = await f.account(id,'operations.standard');
  const compliance = await f.account(id,'compliance.standard');
  const support = await f.account(id,'customer_support.standard');
  const path = 'backoffice/clients/' + id + '/relationships';
  const change = path + '/manager';
  const input = { version: 0,managerId: ops.id,reason: 'Test',reference: 'decision-1' };
  await member.get(path).expect(401);
  await support.get(path).expect(403);
  await ops.get(path.replace(id,other)).expect(403);
  const { body } = await ops.get(path).expect(200);
  expect(body).toMatchObject({ version: 0,manager: null,memberships: [{ userId: member.id }] });
  expect(body.memberships[0]).not.toHaveProperty('email');
  await ops.post(change).send(input).expect(403);
  await f.grant(compliance.id,id);
  await compliance.post(change).send({ ...input,managerId: member.id }).expect(400);
  await compliance.post(change).send({ ...input,managerId: null }).expect(409);
  const key = randomUUID();
  const [one,two] = await Promise.all([compliance.post(change,key).send(input).expect(200),
    compliance.post(change,key).send(input).expect(200)]);
  expect(one.body).toEqual(two.body);
  const receiptPath = 'commands/staff/receipt';
  await ops.get(receiptPath).set('Idempotency-Key',key).expect(404);
  const found = await compliance.get(receiptPath).set('Idempotency-Key',key).expect(200);
  expect(found.body).toMatchObject({ result: 'recorded',action: 'client.manager.change',recordId: one.body.decisionId });
  expect(found.text).not.toContain(input.reference);
  await compliance.post(change,key).send({ ...input,reason: 'different' }).expect(409);
  expect((await ops.get(path)).body.manager).toMatchObject({ userId: ops.id,eligible: true });
  await ops.get(change + '/history').expect(403);
  await f.identity.endMembership(id,member.membership.id);
  expect((await ops.get(path)).body.memberships).toEqual([]);
  await f.db.query("UPDATE auth.staff_profile_grants SET revoked_at=now(),revoked_by=$2,revoke_reason='test',revoke_reference='test' WHERE id=$1",
    [ops.grantId,compliance.id]);
  await ops.get(path).expect(403);
  expect((await compliance.get(path)).body.manager.eligible).toBe(false);
  const remove = { ...input,managerId: null,version: 1,reference: 'decision-2' };
  const edits = await Promise.all([compliance.post(change).send(remove),compliance.post(change).send(remove)]);
  expect(edits.map(r => r.status).sort()).toEqual([200,409]);
  expect((await compliance.get(path)).body.manager).toBeNull();
  const history = await compliance.get(change + '/history').expect(200);
  expect(history.body.decisions.map(d=>d.managerId)).toEqual([null,ops.id]);
  expect(history.body.decisions[0].previousManagerId).toBe(ops.id);
},20000);

const sample = Buffer.from('%PDF-1.4\n% synthetic fixture, never real personal data\n%%EOF\n');
const scanner = outcome => ({ inspect: async () => ({ engine: 'test-only',outcome }) });
const worker = inspector => new InspectionWorker(f.db,f.config.documents,inspector);

it('keeps uploads encrypted and quarantined through failures and scopes every read to the right membership',async () => {
  const id = await f.client();
  const owner = await f.account(id);
  const officer = await f.account(id,'compliance.standard');
  const support = await f.account(id,'customer_support.standard');
  const other = await f.client();
  const outsider = await f.account(other);
  const staff = 'documents/staff/clients/' + id;
  const mine = 'documents/customer/clients/' + id;
  const input = { membershipId: owner.membership.id,category: 'address',reference: 'private-ref' };
  const request = staff + '/requests';
  await owner.post(mine + '/requests').send(input).expect(403);
  await support.post(request).send(input).expect(403);
  await officer.post(request).send({ ...input,membershipId: outsider.membership.id }).expect(404);
  const key = randomUUID();
  const { body } = await officer.post(request,key).send(input).expect(200);
  await officer.post(request,key).send(input).expect(200,body);
  expect(body.maxBytes).toBe(65536);
  const inbox = 'customer/notifications';
  const notices = await owner.get(inbox).expect(200);
  const requests = notices.body.notifications.filter(n=>n.template==='document_requested');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ reference: body.documentRequestId,clientId: id,meaning: 'action_required' });
  expect(notices.text).not.toContain(input.reference);
  expect(notices.text).not.toContain(input.category);
  const open = inbox + '/' + requests[0].id + '/read';
  await outsider.post(open).expect(404);
  const marked = await owner.post(open).expect(200);
  await owner.post(open).expect(200,marked.body);
  const overview = await owner.get(mine + '/requests?status=requested').expect(200);
  expect(overview.text).not.toContain(input.reference);
  const path = mine + '/requests/' + body.documentRequestId + '/files';
  const send = (data,revision=0,token=randomUUID(),actor=owner) => actor.post(path,token)
    .set('X-Document-Revision',String(revision)).type('application/octet-stream').send(data);
  await send(sample,0,randomUUID(),outsider).expect(403);
  await send(randomBytes(65537)).expect(413);
  await send(Buffer.from('not a valid upload')).expect(415);
  await send(sample,100).expect(409);
  const duplicate = randomUUID();
  const [first,retry] = await Promise.all([send(sample,0,duplicate).expect(200),send(sample,0,duplicate).expect(200)]);
  expect(first.body).toEqual(retry.body);
  const fileId = first.body.fileId;
  const download = mine + '/files/' + fileId + '/download';
  const asStaff = staff + '/files/' + fileId + '/download';
  await owner.get(download).expect(404);
  await send(sample,1).expect(409);
  await officer.get(asStaff).expect(403);
  await support.get(request).expect(403);
  const { rows: [sealed] } = await f.db.query('SELECT ciphertext FROM documents.files WHERE id=$1',[fileId]);
  expect(sealed.ciphertext.includes(sample)).toBe(false);
  expect((await owner.get(path)).body.files[0].status).toBe('quarantined');
  const failure = await worker({ inspect: async () => { throw new Error('scanner offline'); } }).next(fileId);
  expect(failure.result).toBe('unavailable');
  await owner.get(download).expect(404);
  await f.db.query('UPDATE documents.pending SET due_at=now() WHERE file_id=$1',[fileId]);
  const next = worker({ inspect: async input => {
    expect(input.content.equals(sample)).toBe(true);
    return { outcome: 'clean',engine: 'test-only' };
  } });
  const results = await Promise.all([next.next(fileId),next.next(fileId)]);
  expect(results.filter(Boolean).map(r=>r.result)).toEqual(['clean']);
  const clean = await owner.get(download).expect(200);
  expect(clean.body).toEqual(sample);
  expect(clean.headers['content-disposition']).toContain('attachment');
  expect(clean.headers['cache-control']).toBe('no-store');
  await outsider.get(download).expect(403);
  await outsider.get(download.replace(id,other)).expect(404);
  await officer.get(asStaff).expect(403);
  await f.grant(officer.id,id);
  const accessed = await officer.get(asStaff).expect(200);
  const log = await f.db.query('SELECT action,record_id FROM api.audit_events WHERE request_id=$1',
    [accessed.headers['x-request-id']]);
  expect(log.rows).toEqual([{ action: 'document.download',record_id: fileId }]);
  await send(sample,1,duplicate).expect(409);
  const second = await send(sample,1).expect(200);
  const replacement = second.body.fileId;
  const late = await worker({ inspect: async () => {
    await f.db.query("UPDATE documents.inspections SET lease_until=now() WHERE file_id=$1 AND finished_at IS NULL",[replacement]);
    await f.db.query("UPDATE documents.pending SET due_at=now() WHERE file_id=$1",[replacement]);
    await worker(scanner('blocked')).next(replacement);
    return { outcome: 'clean',engine: 'late-scanner' };
  } }).next(replacement);
  expect(late.result).toBe('expired');
  await owner.get(download.replace(fileId,second.body.fileId)).expect(404);
  await owner.get(download).expect(200);
  const versions = await owner.get(path).expect(200);
  expect(versions.body.files.map(x=>x.status)).toEqual(['blocked','clean']);
  const holdPath = 'backoffice/clients/' + id + '/retention-holds';
  const reason = { reason: 'Test',reference: 'evidence' };
  const hold = await officer.post(holdPath).send({ scope: 'documents',...reason }).expect(200);
  await expect(f.db.query('DELETE FROM documents.verdicts WHERE file_id=$1',[fileId])).rejects.toThrow('retention hold');
  await officer.post(holdPath + '/' + hold.body.holdId + '/release').send(reason).expect(200);
  await f.identity.endMembership(id,owner.membership.id);
  await owner.get(download).expect(403);
  await owner.post(open).expect(404);
  await f.identity.addMembership(id,owner.id);
  expect((await owner.get(inbox)).body.notifications.some(n=>n.id===requests[0].id)).toBe(false);
  await owner.get(download).expect(404);
  await send(sample,0,duplicate).expect(404);
},20000);

it('saves personal sections independently and does not accept invalid fields or leak prior answers',async () => {
  const id = await f.client('individual');
  const person = await f.account(id);
  const peer = await f.account(id);
  const client = 'customer/clients/' + id;
  const path = client + '/onboarding/draft';
  const input = { section: 'identity',revision: 0,values: { firstName: 'PrivateName',birthDate: '1992-02-29',pepSelfDeclaration: false } };
  await person.post(path).send({ ...input,values: { birthDate: '2025-02-29' } }).expect(400);
  await person.post(path).send({ ...input,values: { kycStatus: 'approved' } }).expect(400);
  await person.post(path).send({ section: 'company',revision: 0,values: { legalName: 'Wrong client' } }).expect(400);
  const key = randomUUID();
  const saved = await person.post(path,key).send(input).expect(200);
  const receipt = 'commands/customer/receipt';
  const lookup = await person.get(receipt).set('Idempotency-Key',key).expect(200);
  expect(lookup.body).toMatchObject({ result: 'recorded',requestId: saved.headers['x-request-id'],recordId: saved.body.revisionId });
  expect(lookup.text).not.toContain('PrivateName');
  await person.get(receipt).query({ requestId: saved.headers['x-request-id'] }).expect(200,lookup.body);
  await person.get(receipt).expect(400);
  await person.get(receipt).set('Idempotency-Key',key).query({ requestId: saved.headers['x-request-id'] }).expect(400);
  await peer.get(receipt).set('Idempotency-Key',key).expect(404);
  await person.post(path,key).send({ ...input,values: { pepSelfDeclaration: false,birthDate: '1992-02-29',
    firstName: 'PrivateName' } }).expect(200,saved.body);
  await person.post(path,key).send({ ...input,values: { firstName: 'New' } }).expect(409);
  const tax = { section: 'tax',revision: 0,values: { residences: [{ country: 'CH',missingTaxIdReason: 'Pending number' }] } };
  await person.post(path).send(tax).expect(200);
  const volume = amount => ({ section: 'activity',revision: 0,values: { expectedMonthlyVolume: { currency: 'CHF',amount } } });
  await person.post(path).send(volume(1.5)).expect(400);
  await person.post(path).send(volume('1e6')).expect(400);
  await person.post(path).send(volume('100.010000000000000001')).expect(200);
  expect((await peer.get(path).expect(200)).body.sections).toEqual([]);
  const draft = await person.get(path).expect(200);
  expect(draft.body.sections).toHaveLength(3);
  expect(draft.body.sections[0].values.expectedMonthlyVolume.amount).toBe('100.010000000000000001');
  expect(draft.body.sections.find(s=>s.section==='identity').values).toEqual(input.values);
  const edits = await Promise.all(['First','Second'].map(firstName =>
    person.post(path).send({ ...input,revision: 1,values: { firstName } })));
  expect(edits.map(x=>x.status).sort()).toEqual([200,409]);
  await person.post(path,key).send(input).expect(200,saved.body);
  const { rows } = await f.db.query('SELECT * FROM onboarding.draft_revisions WHERE membership_id=$1',[person.membership.id]);
  expect(rows).toHaveLength(4);
  for (const row of rows) expect(row.ciphertext.includes('PrivateName')).toBe(false);
  expect((await person.get(client)).body.lifecycleStatus).toBe('onboarding');
  await f.identity.endMembership(id,person.membership.id);
  await person.get(path).expect(403);
  await person.get(receipt).set('Idempotency-Key',key).expect(403);
  await f.identity.addMembership(id,person.id);
  await person.get(receipt).set('Idempotency-Key',key).expect(404);
  expect((await person.get(path)).body.sections).toEqual([]);
  await person.post(path,key).send(input).expect(409);
});

it('keeps a person in multiple capacities, validates ownership references and protects replacement representatives',async () => {
  const id = await f.client();
  const rep = await f.account(id);
  const path = 'customer/clients/' + id + '/onboarding/draft';
  const person = { partyId: randomUUID(),roles: ['director','signatory'],firstName: 'Synthetic' };
  const company = { partyId: randomUUID(),legalName: 'Holding' };
  const input = { section: 'ownership',revision: 0,values: { people: [person],holdingCompanies: [company],
    interests: [{ ownerId: person.partyId,companyId: company.partyId,sharePercent: '12.34000' },
      { ownerId: company.partyId,sharePercent: '100' }] } };
  const invalid = changes => rep.post(path).send({ ...input,values: { ...input.values,...changes } }).expect(400);
  await invalid({ people: [person,{ ...person,roles: ['controller'] }] });
  await invalid({ interests: [{ ownerId: randomUUID(),sharePercent: '1' }] });
  await invalid({ interests: [{ ownerId: person.partyId,sharePercent: '100.01' }] });
  await rep.post(path).send(input).expect(200);
  expect((await rep.get(path)).body.sections[0].values).toEqual(input.values);
  await f.identity.endMembership(id,rep.membership.id);
  const replacement = await f.account(id);
  expect((await replacement.get(path).expect(200)).body.sections).toEqual([]);
  await rep.get(path).expect(403);
});

it('rotates fixture keys atomically, leaves old document bytes intact and preserves OTP replay protection',async () => {
  // Limit every operation, including the inventory, to synthetic users from this run.
  const id = await f.client('individual');
  const owner = await f.account(id);
  const path = 'customer/clients/' + id + '/onboarding/draft';
  await owner.post(path).send({ section: 'identity',revision: 0,values: { firstName: 'Test' } }).expect(200);
  await f.db.query("UPDATE auth.credentials SET totp_key_id=NULL WHERE user_id=$1",[owner.id]);
  const identity = () => f.db.query('SELECT * FROM auth.credentials WHERE user_id=$1',[owner.id]).then(r=>r.rows[0]);
  const old = await identity();
  const next = randomBytes(32);
  const broken = { ...f.config,authTotpKey: next,previousTotpKeys: [] };
  await expect(rotate(f.db,broken,'totp','test-batch',f.users)).rejects.toThrow();
  expect((await identity()).totp_secret).toBe(old.totp_secret);
  const newRing = ring => keyRing('next:' + randomBytes(32).toString('base64url') + ',' + ring.active + ':' +
    ring.keys.get(ring.active).toString('base64url'));
  const config = { ...broken,previousTotpKeys: [f.config.authTotpKey],onboarding: newRing(f.config.onboarding),
    documents: { ...f.config.documents,...newRing(f.config.documents) } };
  const before = await f.db.query('SELECT id,ciphertext,wrapped_key FROM documents.files WHERE uploaded_by=ANY($1::uuid[]) ORDER BY id',[f.users]);
  for (const purpose of ['totp','documents','onboarding']) {
    const check = await rotate(f.db,config,purpose,undefined,f.users);
    expect(check.changed).toBe(0);
    const result = await rotate(f.db,config,purpose,'test-rotation',f.users);
    expect(result.changed).toBe(check.remaining);
    expect(result.remaining).toBe(0);
    expect((await rotate(f.db,config,purpose,'test-rotation',f.users)).changed).toBe(0);
  }
  const updated = await identity();
  expect(updated.last_totp_step).toBe(old.last_totp_step);
  expect(updated.version).toBe(old.version);
  expect(updated.totp_key_id).toBe(totpKeyId(next));
  expect(readTotp(updated.totp_secret,'customer:'+owner.id,updated.totp_key_id,[next]))
    .toBe(readTotp(old.totp_secret,'customer:'+owner.id,null,[f.config.authTotpKey]));
  const after = await f.db.query('SELECT id,ciphertext,wrapped_key FROM documents.files WHERE uploaded_by=ANY($1::uuid[]) ORDER BY id',[f.users]);
  before.rows.forEach((row,i) => {
    expect(after.rows[i].ciphertext.equals(row.ciphertext)).toBe(true);
    expect(after.rows[i].wrapped_key.equals(row.wrapped_key)).toBe(false);
  });
  Object.assign(f.config,config);
  expect((await owner.get(path).expect(200)).body.sections[0].values.firstName).toBe('Test');
},20000);
