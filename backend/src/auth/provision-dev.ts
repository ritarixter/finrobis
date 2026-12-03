import { readFileSync } from 'node:fs';
import type { Pool } from 'pg';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { AuthService } from './auth.service.js';

if (process.env.NODE_ENV !== 'development') {
  throw new Error('Local provisioning requires NODE_ENV=development');
}

const hostname = new URL(loadConfig(process.env).databaseUrl).hostname;
if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
  throw new Error('Local provisioning requires a loopback PostgreSQL address');
}

const app = await createApp();
try {
  await app.init();
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const { userId, audience, password, totpSecret, bootstrapAdmin } = input;
  if (typeof userId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(userId) ||
      (audience !== 'customer' && audience !== 'staff') || typeof password !== 'string' ||
      typeof totpSecret !== 'string' || (bootstrapAdmin === true && audience !== 'staff')) {
    throw new Error('Invalid provisioning input');
  }

  const now = new Date();
  const contacts = audience === 'customer' ? { emailAt: now, phoneAt: now } : undefined;
  if (!await app.get(AuthService).setCredentials(userId, audience, password, totpSecret, contacts)) {
    throw new Error('User must already exist');
  }

  if (bootstrapAdmin === true) {
    await app.get<Pool>(POSTGRES_POOL).query(
      `INSERT INTO auth.staff_profile_grants (user_id, profile_code, grant_reason, grant_reference)
       VALUES ($1, 'backoffice_admin.standard', 'Local development bootstrap', 'local-dev')
       ON CONFLICT DO NOTHING`,
      [userId],
    );
  }
  process.stdout.write('Local credentials configured.\n');
} catch {
  process.stderr.write('Provisioning failed. Check the input, user, migrations and local auth configuration.\n');
  process.exitCode = 1;
} finally {
  await app.close();
}
