import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomBytes, randomUUID } from 'node:crypto';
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

async function client() {
  const row = await app.get(ClientIdentityService).createClient('business', 'Synthetic Client');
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
        await postgres.query('DELETE FROM auth.staff_profile_grants WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.security_events WHERE user_id = ANY($1::uuid[])', [ids]);
        await postgres.query('DELETE FROM auth.credentials WHERE user_id = ANY($1::uuid[])', [ids]);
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

    await asCustomer(own.id).expect(200).expect(({ body }) => expect(body.id).toBe(own.id));
    await asCustomer(other.id).expect(403);
    await identity.endMembership(own.id, membership.id);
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

  it('limits login attempts for the same account', async () => {
    const customer = await user('customer');
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await login(customer, '000000', 'Incorrect-Passphrase').expect(401);
    }
    await login(customer).expect(429);
  });
});
