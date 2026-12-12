import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { AgreementsService } from '../dist/agreements/agreements.service.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { AuthService } from '../dist/auth/auth.service.js';
import { digestToken } from '../dist/auth/crypto.js';
import { ClientIdentityService } from '../dist/client-identity/client-identity.service.js';
import { POSTGRES_POOL, REDIS_CLIENT } from '../dist/infrastructure.js';

const password = 'Synthetic-Passphrase-42';
const fixture = randomUUID();
const clients = [];
const accounts = [];
let app;
let postgres;

function api() {
  return request(app.getHttpServer());
}

function login(account, otp = account.totp.generate(), enteredPassword = password) {
  return api().post(`/api/v1/auth/${account.audience}/login`)
    .send({ email: account.email.toUpperCase(), password: enteredPassword, otp });
}

async function user(audience) {
  const identity = app.get(ClientIdentityService);
  const row = await identity.createUser('Synthetic User', `${audience}-${accounts.length}-${fixture}@example.test`);
  const totp = new TOTP({ secret: new Secret({ size: 20 }), period: 30 });
  const account = { ...row, totp, audience };
  accounts.push(account);
  const now = new Date();
  await app.get(AuthService).setCredentials(
    row.id, audience, password, totp.secret.base32,
    audience === 'customer' ? { emailAt: now, phoneAt: now } : undefined,
  );
  return account;
}

async function client(kind = 'business') {
  const row = await app.get(ClientIdentityService).createClient(kind, 'Synthetic Client');
  clients.push(row.id);
  return row;
}

describe('Auth and RBAC with PostgreSQL and Redis', () => {
  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a migrated test database');
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380/13';
    process.env.NODE_ENV = 'test';
    process.env.AUTH_TOTP_KEY = randomBytes(32).toString('base64url');
    app = await createApp();
    await app.init();
    postgres = app.get(POSTGRES_POOL);
    await postgres.query('SELECT user_id FROM auth.credentials LIMIT 0');
  });

  afterAll(async () => {
    try {
      if (postgres) {
        const ids = accounts.map(({ id }) => id);
        await postgres.query('DELETE FROM api.command_receipts WHERE actor_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.staff_profile_grants WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM notifications.inbox WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.security_events WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.credentials WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query(`DELETE FROM agreements.acceptances WHERE document_id IN (
          SELECT d.id FROM agreements.documents d JOIN client_identity.memberships m ON d.membership_id=m.id WHERE m.client_id=ANY($1::uuid[])
        )`, [clients]);
        await postgres.query(`DELETE FROM agreements.documents WHERE membership_id IN (
          SELECT id FROM client_identity.memberships WHERE client_id=ANY($1::uuid[])
        )`, [clients]);
        await postgres.query('DELETE FROM client_identity.memberships WHERE client_id = ANY($1::uuid[])', [clients]);
        await postgres.query('DELETE FROM client_identity.clients WHERE id = ANY($1::uuid[])', [clients]);
        await postgres.query('DELETE FROM client_identity.users WHERE id = ANY($1::uuid[])', [ids]);
        const redis = app.get(REDIS_CLIENT);
        await redis.del(
          ...accounts.map(({ audience, id }) => `auth:login:account:${audience}:${id}`),
          `auth:login:ip:${digestToken('::ffff:127.0.0.1')}`,
          `auth:login:ip:${digestToken('127.0.0.1')}`,
        );
      }
    } finally {
      await app?.close();
    }
  });

  it('requires both factors, consumes TOTP once, and issues a revocable customer session', async () => {
    const customer = await user('customer');
    const goodCode = customer.totp.generate();
    const possibleCodes = [-30_000, 0, 30_000].map((offset) => customer.totp.generate({ timestamp: Date.now() + offset }));
    const wrongCode = ['000000', '000001', '000002', '000003'].find((code) => !possibleCodes.includes(code));
    await login(customer, wrongCode).expect(401);
    const concurrent = await Promise.all([login(customer, goodCode), login(customer, goodCode)]);
    expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 401]);

    const { token, userId } = concurrent.find(({ status }) => status === 200).body;
    expect(userId).toBe(customer.id);
    const { rows: [session] } = await postgres.query('SELECT token_hash FROM auth.sessions WHERE user_id = $1', [customer.id]);
    expect(session.token_hash).toBe(digestToken(token));

    await api().get('/api/v1/auth/staff/me').auth(token, { type: 'bearer' }).expect(401);
    await api().get('/api/v1/auth/customer/me').auth(token, { type: 'bearer' }).expect(200);
    await api().post('/api/v1/auth/customer/logout').auth(token, { type: 'bearer' }).expect(204);
    await api().get('/api/v1/auth/customer/me').auth(token, { type: 'bearer' }).expect(401);
  });

  it('checks active customer membership on each request', async () => {
    const customer = await user('customer');
    const own = await client();
    const other = await client();
    const identity = app.get(ClientIdentityService);
    const membership = await identity.addMembership(own.id, customer.id);
    const { body: { token } } = await login(customer).expect(200);
    const asCustomer = (id) => api().get(`/api/v1/customer/clients/${id}`).auth(token, { type: 'bearer' });

    const available = () => api().get('/api/v1/customer/clients').auth(token, { type: 'bearer' });
    const mine = await available().expect(200);
    expect(mine.body.clients.map(c => c.id)).toEqual([own.id]);
    await available().query({ after: own.id }).expect(200, { clients: [], nextCursor: null });
    await asCustomer(own.id).expect(200).expect(({ body }) => expect(body.id).toBe(own.id));
    await asCustomer(other.id).expect(403);
    await identity.endMembership(own.id, membership.id);
    await available().expect(200, { clients: [], nextCursor: null });
    await asCustomer(own.id).expect(403);
  });

  it('applies and revokes scoped staff profiles within existing sessions', async () => {
    const admin = await user('staff');
    const staff = await user('staff');
    const own = await client();
    const other = await client();
    await postgres.query(
      `INSERT INTO auth.staff_profile_grants (user_id, profile_code, grant_reason, grant_reference)
       VALUES ($1, 'backoffice_admin.standard', 'Integration fixture', 'test-bootstrap')`, [admin.id],
    );
    const { body: { token: adminToken } } = await login(admin).expect(200);
    const { body: { token: staffToken } } = await login(staff).expect(200);
    const staffRead = (id) => api().get(`/api/v1/backoffice/clients/${id}`).auth(staffToken, { type: 'bearer' });
    const grantsPath = `/api/v1/backoffice/access/users/${staff.id}/grants`;
    const assignment = { profileCode: 'operations.standard', clientId: own.id, reason: 'Approved assignment', reference: 'decision-1' };
    await staffRead(own.id).expect(403);
    await api().post(grantsPath).auth(staffToken, { type: 'bearer' }).send(assignment).expect(403);
    await api().post(`/api/v1/backoffice/access/users/${admin.id}/grants`)
      .auth(adminToken, { type: 'bearer' })
      .send({ profileCode: 'backoffice_admin.standard', reason: 'Self assignment', reference: 'decision-0' }).expect(403);
    const { body: grant } = await api().post(grantsPath).auth(adminToken, { type: 'bearer' }).send(assignment).expect(201);
    expect(grant.grantedBy).toBe(admin.id);
    await staffRead(own.id).expect(200);
    await staffRead(other.id).expect(403);
    await api().get(`/api/v1/backoffice/clients/${own.id}`).auth(adminToken, { type: 'bearer' }).expect(403);
    await api().post(`/api/v1/backoffice/access/grants/${grant.id}/revoke`)
      .auth(adminToken, { type: 'bearer' }).send({ reason: 'Access ended', reference: 'decision-2' }).expect(204);
    await staffRead(own.id).expect(403);
    const { body: { grants } } = await api().get(grantsPath).auth(adminToken, { type: 'bearer' }).expect(200);
    expect(grants).toMatchObject([{ id: grant.id, revokeReference: 'decision-2', revokedBy: admin.id }]);
  });

  it('commits one access decision and never revives it on a late or unauthorized retry', async () => {
    const admin = await user('staff');
    const staff = await user('staff');
    const scope = await client();
    await postgres.query(
      `INSERT INTO auth.staff_profile_grants (user_id, profile_code, grant_reason, grant_reference)
       VALUES ($1, 'backoffice_admin.standard', 'Integration fixture', 'test-bootstrap')`, [admin.id],
    );
    const { body: { token } } = await login(admin).expect(200);
    const path = (id) => '/api/v1/backoffice/access/users/' + id + '/grants';
    const key = randomUUID();
    const assignment = { profileCode: 'operations.standard', clientId: scope.id, reason: 'Test', reference: 'approval-1' };
    const send = (url, data, id = key) => api().post(url).auth(token, { type: 'bearer' })
      .set('Idempotency-Key', id).send(data);
    await send(path(admin.id.toUpperCase()), assignment).expect(403);
    await send(path(staff.id), assignment, 'short').expect(400);
    await send(path(staff.id), { ...assignment, grantedBy: admin.id }).expect(400);
    const [first, replay] = await Promise.all([
      send(path(staff.id), assignment).expect(201), send(path(staff.id), assignment).expect(201),
    ]);
    expect(first.body).toEqual(replay.body);
    await send(path(staff.id), { ...assignment, reference: 'changed' }).expect(409);
    const url = '/api/v1/backoffice/access/grants/' + first.body.id + '/revoke';
    const revokeKey = randomUUID();
    const revoke = { reason: 'End', reference: 'approval-2' };
    await send(url, revoke).expect(409);
    await send(url, revoke, revokeKey).expect(204);
    await send(url, revoke, revokeKey).expect(204);
    const late = await send(path(staff.id), assignment).expect(201);
    expect(late.body.revokedBy).toBe(admin.id);
    const receipts = await postgres.query('SELECT * FROM api.command_receipts WHERE actor_id=$1', [admin.id]);
    expect(receipts.rows).toHaveLength(2);
    expect([first.headers['x-request-id'], replay.headers['x-request-id']])
      .toContain(receipts.rows.find(r => r.action === 'access.grant').request_id);
    expect(JSON.stringify(receipts.rows)).not.toContain(key);
    await postgres.query(`UPDATE auth.staff_profile_grants SET revoked_at=now(), revoked_by=$2,
      revoke_reason='end', revoke_reference='fixture' WHERE user_id=$1`, [admin.id, staff.id]);
    await send(path(staff.id), assignment).expect(403);
  });

  it('lists only effective staff access for an authorized reviewer', async () => {
    const admin = await user('staff');
    const staff = await user('staff');
    const disabled = await user('staff');
    const scope = await client();
    await postgres.query(
      `INSERT INTO auth.staff_profile_grants (user_id, profile_code, client_id, grant_reason, grant_reference)
       VALUES ($1, 'backoffice_admin.standard', NULL, 'Integration fixture', 'test-bootstrap'),
              ($2, 'operations.standard', $4, 'Integration fixture', 'test-active'),
              ($3, 'operations.standard', $4, 'Integration fixture', 'test-disabled')`,
      [admin.id, staff.id, disabled.id, scope.id],
    );
    const { body: { token: adminToken } } = await login(admin).expect(200);
    const { body: { token: staffToken } } = await login(staff).expect(200);
    await app.get(AuthService).disableCredentials(disabled.id, 'staff');
    const path = '/api/v1/backoffice/access/grants';
    await api().get(path).expect(401);
    await api().get(path).auth(staffToken, { type: 'bearer' }).expect(403);
    const report = () => api().get(path).auth(adminToken, { type: 'bearer' });
    const { body } = await report().expect('Cache-Control', 'no-store').expect(200);
    await report().query({ to: '2000-01-01T00:00:00Z' }).expect(200, { grants: [], nextCursor: null });
    await report().query({ from: 'bad date' }).expect(400);
    const entry = body.grants.find((grant) => grant.userId === staff.id);
    expect(entry).toMatchObject({ userName: staff.fullName, roleCode: 'operations', clientId: scope.id });
    expect(body.grants.some((grant) => grant.userId === disabled.id)).toBe(false);
    const after = await report().query({ after: entry.id }).expect(200);
    expect(after.body.grants.some(({ id }) => id === entry.id)).toBe(false);
    await api().post(`/api/v1/backoffice/access/grants/${entry.id}/revoke`)
      .auth(adminToken, { type: 'bearer' }).send({ reason: 'Access ended', reference: 'report-revoke' }).expect(204);
    const updated = await report().expect(200);
    expect(updated.body.grants.some(({ id }) => id === entry.id)).toBe(false);
  });

  it('invalidates a session on inactivity or on a credential change', async () => {
    const idle = await user('staff');
    const rotating = await user('staff');
    const { body: { token: idleToken } } = await login(idle).expect(200);
    const issuedCode = rotating.totp.generate();
    const { body: { token: rotatingToken } } = await login(rotating, issuedCode).expect(200);

    await postgres.query("UPDATE auth.sessions SET last_seen_at = statement_timestamp() - interval '16 minutes' WHERE user_id = $1", [idle.id]);
    await api().get('/api/v1/auth/staff/me').auth(idleToken, { type: 'bearer' }).expect(401);
    await app.get(AuthService).setCredentials(rotating.id, 'staff', password + '2', rotating.totp.secret.base32);
    await api().get('/api/v1/auth/staff/me').auth(rotatingToken, { type: 'bearer' }).expect(401);
    await login(rotating, issuedCode, password + '2').expect(401);
  });

  it('shows only active own sessions, revokes another device once and records safe history', async () => {
    const customer = await user('customer');
    const other = await user('customer');
    const signed = await login(customer).expect(200);
    const token = signed.body.token;
    const { body: { token: foreign } } = await login(other).expect(200);
    const original = randomBytes(32).toString('base64url');
    const { rows: [second] } = await postgres.query(
      `INSERT INTO auth.sessions (token_hash,user_id,audience,credential_version,expires_at)
       SELECT $1,user_id,audience,version,now()+interval '1 hour' FROM auth.credentials WHERE user_id=$2 RETURNING id`,
      [digestToken(original), customer.id],
    );
    const path = '/api/v1/auth/customer/';
    const sessions = (value) => api().get(path + 'sessions').auth(value, { type: 'bearer' });
    const revoke = (id) => api().post(path + 'sessions/' + id + '/revoke').auth(token, { type: 'bearer' });
    const { body: { sessions: mine }, text } = await sessions(token).expect(200);
    expect(mine).toHaveLength(2);
    expect(mine.find(row => !row.current).id).toBe(second.id);
    const current = mine.find(row => row.current);
    expect(text).not.toContain(token);
    expect(text).not.toContain(digestToken(token));
    await revoke(current.id).expect(400);
    const outsider = await sessions(foreign).expect(200);
    await revoke(outsider.body.sessions[0].id).expect(404);
    await revoke(second.id).send({ actor: other.id }).expect(400);
    await sessions(original).expect(200);
    await Promise.all([revoke(second.id).expect(204), revoke(second.id).expect(204)]);
    await sessions(original).expect(401);
    await sessions(foreign).expect(200);
    expect((await sessions(token).expect(200)).body.sessions).toHaveLength(1);
    const history = () => api().get(path + 'security-events').auth(token, { type: 'bearer' });
    const { body: { events } } = await history().expect(200);
    expect(events.map(e => e.event)).toEqual(['session_revoked','login_succeeded','credentials_set']);
    expect(events[0].sessionId).toBe(second.id);
    expect(events[1]).toMatchObject({ requestId: signed.headers['x-request-id'], sessionId: current.id });
    const tail = await history().query({ after: events[1].id }).expect(200);
    expect(tail.body.events).toEqual([events[2]]);
    const hidden = await history().query({ after: randomUUID() }).expect(200);
    expect(hidden.body.events).toEqual([]);
  });

  it('binds explicit consent to an individual, membership and immutable version, including on retry', async () => {
    const agreements = app.get(AgreementsService);
    const identity = app.get(ClientIdentityService);
    const customer = await user('customer');
    const { body: { token } } = await login(customer).expect(200);
    const owner = await client('individual');
    const other = await client('individual');
    const company = await client();
    const link = await identity.addMembership(owner.id, customer.id);
    const companyLink = await identity.addMembership(company.id, customer.id);
    const draft = { membershipId: link.id, category: 'terms', version: '1', code: 'terms', locale: 'ru',
      approvalReference: 'internal-test-reference', title: 'Условия теста', content: 'Тестовая строка.\nВторой абзац.' };
    await expect(agreements.issue({ ...draft, membershipId: companyLink.id })).rejects.toMatchObject({ status: 404 });
    const first = await agreements.issue(draft);
    expect(first.sha256).toBe(createHash('sha256').update(draft.content).digest('hex'));
    expect(await agreements.issue(draft)).toEqual(first);
    await expect(agreements.issue({ ...draft, content: 'Rewritten' })).rejects.toMatchObject({ status: 409 });
    const path = '/api/v1/customer/clients/' + owner.id + '/agreements';
    const get = url => api().get(url).auth(token, { type: 'bearer' });
    const accept = (id, data, key = randomUUID()) => api().post(path + '/' + id + '/accept')
      .auth(token, { type: 'bearer' }).set('Idempotency-Key', key).send(data);
    await get(path.replace(owner.id, other.id)).expect(403);
    const page = await get(path).expect(200);
    expect(page.text).not.toContain(draft.approvalReference);
    expect(page.body.documents[0]).not.toHaveProperty('content');
    const preview = await get(path + '/' + first.id).expect(200);
    expect(preview.body).toMatchObject({ content: draft.content, current: true, acceptedAt: null });
    const data = { accepted: true, version: '1', sha256: first.sha256 };
    await accept(first.id, { ...data, accepted: false }).expect(400);
    await accept(first.id, { ...data, userId: customer.id }).expect(400);
    await accept(first.id, { ...data, version: '2' }).expect(409);
    await accept(first.id, { ...data, sha256: '0'.repeat(64) }).expect(409);
    const key = randomUUID();
    const [one, two] = await Promise.all([accept(first.id, data, key).expect(200), accept(first.id, data, key).expect(200)]);
    expect(one.body).toEqual(two.body);
    expect([one.headers['x-request-id'],two.headers['x-request-id']]).toContain(one.body.requestId);
    await accept(first.id, data).expect(409);
    const second = await agreements.issue({ ...draft, version: '2', content: 'Another text', replaces: first.id });
    const latest = await agreements.issue({ ...draft, version: '3', content: 'Latest text', replaces: second.id });
    await accept(second.id, { ...data, version: '2', sha256: second.sha256 }).expect(409);
    await accept(first.id, data, key).expect(200, one.body);
    const versions = await get(path).expect(200);
    expect(versions.body.documents.map(d => [d.id,d.current,d.acceptedAt])).toEqual([
      [latest.id,true,null], [second.id,false,null], [first.id,false,one.body.acceptedAt],
    ]);
    await expect(postgres.query('UPDATE agreements.documents SET content=$1 WHERE id=$2', ['rewrite',first.id]))
      .rejects.toThrow('append-only');
    expect((await get('/api/v1/customer/clients/' + owner.id).expect(200)).body.lifecycleStatus).toBe('onboarding');
    await identity.endMembership(owner.id, link.id);
    await get(path).expect(403);
    await accept(first.id, data, key).expect(403);
    await identity.addMembership(owner.id, customer.id);
    await get(path + '/' + first.id).expect(404);
    await accept(first.id, data, key).expect(409);
  });

  it('limits protected requests per identity and action, keeps logout available', async () => {
    const customer = await user('customer');
    const { body: { token } } = await login(customer).expect(200);
    const redis = app.get(REDIS_CLIENT);
    const base = '/api/v1/auth/customer/';
    const read = () => api().get(base + 'me').auth(token, { type: 'bearer' });
    const write = () => api().post(base + 'sessions/' + randomUUID() + '/revoke').auth(token, { type: 'bearer' });
    const readKey = 'api:read:customer:' + customer.id;
    const privilegeKey = 'api:privileged:customer:' + customer.id;
    try {
      await redis.set(readKey, '999999', 'EX', 45);
      const limited = await read().expect(429);
      expect(limited.body.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      await write().expect(404);
      await redis.del(readKey);
      await redis.set(privilegeKey, '999999', 'EX', 30);
      await write().expect(429);
      await read().expect(200);
      await api().post(base + 'logout').auth(token, { type: 'bearer' }).expect(204);
      await read().expect(401);
    } finally {
      await redis.del(readKey, privilegeKey);
    }
  });

  it('keeps security notices personal, deduplicates reads and never changes the source event', async () => {
    const customer = await user('customer');
    const other = await user('customer');
    const staff = await user('staff');
    const { body: { token } } = await login(customer).expect(200);
    const { body: { token: foreign } } = await login(other).expect(200);
    const { body: { token: office } } = await login(staff).expect(200);
    const path = '/api/v1/customer/notifications';
    const list = (value = token) => api().get(path).auth(value, { type: 'bearer' });
    await list(office).expect(401);
    await list().query({ state: 'invalid' }).expect(400);
    const notices = await list().query({ state: 'unread' }).expect(200);
    expect(notices.body.notifications).toHaveLength(1);
    const notice = notices.body.notifications[0];
    expect(notice).toMatchObject({ template: 'credentials_set', meaning: 'completed', readAt: null });
    for (const secret of [token, customer.email, password, customer.totp.secret.base32]) expect(notices.text).not.toContain(secret);
    const read = (value = token) => api().post(path + '/' + notice.id + '/read').auth(value, { type: 'bearer' });
    await read(foreign).expect(404);
    const [first, retry] = await Promise.all([read().expect(200),read().expect(200)]);
    expect(first.body).toEqual(retry.body);
    expect(first.body.readAt).toBeTruthy();
    await list().query({ state: 'unread' }).expect(200, { notifications: [], nextCursor: null });
    expect((await list().query({ state: 'read' })).body.notifications).toEqual([first.body]);
    const history = await api().get('/api/v1/auth/customer/security-events').auth(token, { type: 'bearer' }).expect(200);
    expect(history.body.events.find(e => e.id === notice.reference).event).toBe('credentials_set');
    await postgres.query('UPDATE client_identity.users SET email=$2 WHERE id=$1', [customer.id, 'changed-' + customer.email]);
    await list().expect(401);
    const newEvents = await postgres.query('SELECT template FROM notifications.inbox WHERE user_id=$1 ORDER BY created_at', [customer.id]);
    expect(newEvents.rows.map(e => e.template)).toEqual(['credentials_set','credentials_disabled']);
  }, 15000);

  it('limits login attempts for the same account', async () => {
    const customer = await user('customer');
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await login(customer, '000000', 'Incorrect-Passphrase').expect(401);
    }
    await login(customer).expect(429);
  });
});
