import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { Secret, TOTP } from 'otpauth';
import { createApp } from '../dist/app.js';
import { APP_CONFIG } from '../dist/config.js';
import { AuthService } from '../dist/auth/auth.service.js';
import { ClientIdentityService } from '../dist/client-identity/client-identity.service.js';
import { digestToken } from '../dist/auth/crypto.js';
import { POSTGRES_POOL, REDIS_CLIENT } from '../dist/infrastructure.js';

export async function cabinet() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.includes('test')) throw new Error('Use an isolated test database');
  const secret = () => randomBytes(32).toString('base64url');
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: url, REDIS_URL: 'redis://127.0.0.1:6380/11',
    AUTH_TOTP_KEY: secret(), ONBOARDING_KEYS: 'test-drafts:' + secret(), DOCUMENT_KEYS: 'test:' + secret(),
    DOCUMENT_MAX_BYTES: '65536', DOCUMENT_FORMATS: 'image/png,application/pdf',
  });
  const app = await createApp();
  await app.init();
  const db = app.get(POSTGRES_POOL);
  const identity = app.get(ClientIdentityService);
  const config = app.get(APP_CONFIG);
  const clients = [];
  const users = [];
  const profile = 'fixture.' + randomUUID();
  await db.query("INSERT INTO auth.staff_profiles(code,role_code,is_standard) VALUES ($1,'operations',false)",[profile]);
  await db.query(
    "INSERT INTO auth.staff_profile_permissions(profile_code,permission) VALUES ($1,'document.download'),($1,'client.manager.assign')",
    [profile],
  );

  async function client(kind='business') {
    const row = await identity.createClient(kind,'Test client');
    clients.push(row.id);
    return row.id;
  }

  async function grant(id,clientId,role=profile) {
    const { rows: [row] } = await db.query(
      `INSERT INTO auth.staff_profile_grants(user_id,client_id,profile_code,grant_reason,grant_reference)
       VALUES ($1,$2,$3,'Test only','fixture') RETURNING id`,[id,clientId,role],
    );
    return row.id;
  }

  async function account(clientId,role) {
    const audience = role ? 'staff' : 'customer';
    const user = await identity.createUser('Test user',randomUUID() + '@example.test');
    users.push(user.id);
    const password = secret();
    const now = new Date();
    const totp = new TOTP({ secret: new Secret({ size: 20 }) });
    await app.get(AuthService).setCredentials(user.id,audience,password,totp.secret.base32,
      role ? undefined : { emailAt: now,phoneAt: now });
    const membership = role ? null : await identity.addMembership(clientId,user.id);
    const grantId = role ? await grant(user.id,clientId,role) : null;
    const api = () => request(app.getHttpServer());
    const { body: { token } } = await api().post('/api/v1/auth/' + audience + '/login')
      .send({ email: user.email,password,otp: totp.generate() }).expect(200);
    const get = path => api().get('/api/v1/' + path).auth(token,{ type: 'bearer' });
    const post = (path, key=randomUUID()) => api().post('/api/v1/' + path)
      .auth(token,{ type: 'bearer' }).set('Idempotency-Key',key);
    return { id: user.id, membership, grantId, get, post };
  }

  async function close() {
    try {
      await db.query('DELETE FROM api.command_receipts WHERE actor_id=ANY($1::uuid[])',[users]);
      await db.query('DELETE FROM notifications.inbox WHERE user_id=ANY($1::uuid[])',[users]);
      for (const table of ['retention.holds','documents.pending','documents.inspections','documents.verdicts',
        'documents.files','documents.requests','onboarding.draft_revisions','client_identity.manager_decisions','auth.staff_profile_grants',
        'client_identity.memberships']) {
        await db.query('DELETE FROM ' + table + ' WHERE client_id=ANY($1::uuid[])',[clients]);
      }
      for (const table of ['auth.sessions','auth.security_events','auth.credentials']) {
        await db.query('DELETE FROM ' + table + ' WHERE user_id=ANY($1::uuid[])',[users]);
      }
      await db.query('DELETE FROM auth.staff_profile_permissions WHERE profile_code=$1',[profile]);
      await db.query('DELETE FROM auth.staff_profiles WHERE code=$1',[profile]);
      await db.query('DELETE FROM client_identity.clients WHERE id=ANY($1::uuid[])',[clients]);
      await db.query('DELETE FROM client_identity.users WHERE id=ANY($1::uuid[])',[users]);
      await app.get(REDIS_CLIENT).del(...['::ffff:127.0.0.1','127.0.0.1'].map(ip=>'auth:login:ip:'+digestToken(ip)));
    } finally {
      await app.close();
    }
  }

  return { app, db, config, identity, client, account, grant, users, close };
}
