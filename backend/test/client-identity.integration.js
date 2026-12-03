import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { ClientIdentityService } from '../dist/client-identity/client-identity.service.js';
import { POSTGRES_POOL } from '../dist/infrastructure.js';

describe('Client identity with PostgreSQL', () => {
  const fixture = randomUUID();
  const users = [];
  const clients = [];
  let app;
  let identity;
  let postgres;

  beforeAll(async () => {
    const databaseUrl = process.env.TEST_DATABASE_URL;
    if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a migrated test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL ??= 'redis://127.0.0.1:6380';
    process.env.NODE_ENV = 'test';
    app = await createApp();
    await app.init();
    identity = app.get(ClientIdentityService);
    postgres = app.get(POSTGRES_POOL);
    await postgres.query('SELECT id FROM client_identity.memberships LIMIT 0');
  });

  afterAll(async () => {
    try {
      if (postgres) {
        await postgres.query('DELETE FROM client_identity.memberships WHERE client_id = ANY($1::uuid[])', [clients]);
        await postgres.query('DELETE FROM client_identity.clients WHERE id = ANY($1::uuid[])', [clients]);
        await postgres.query('DELETE FROM client_identity.users WHERE id = ANY($1::uuid[])', [users]);
      }
    } finally {
      await app?.close();
    }
  });

  async function createUser(index) {
    const user = await identity.createUser('Test Person', `  USER${index}-${fixture}@EXAMPLE.TEST  `);
    users.push(user.id);
    return user;
  }

  async function createClient(kind) {
    const client = await identity.createClient(kind, 'Synthetic Client');
    clients.push(client.id);
    return client;
  }

  it('keeps login identity separate and uses scoped membership lookups', async () => {
    const user = await createUser(1);
    const client = await createClient('individual');
    const otherClient = await createClient('individual');

    expect(user.email).toBe(`user1-${fixture}@example.test`);
    await expect(identity.createUser('Other Person', user.email.toUpperCase())).rejects.toMatchObject({
      code: '23505',
    });
    expect(client.lifecycleStatus).toBe('onboarding');
    const membership = await identity.addMembership(client.id, user.id);
    expect(membership).toMatchObject({ clientId: client.id, userId: user.id, endedAt: null });
    await expect(identity.findActiveMembership(client.id, user.id)).resolves.toEqual(membership);
    await expect(identity.findActiveMembership(otherClient.id, user.id)).resolves.toBeNull();
    await expect(identity.endMembership(otherClient.id, membership.id)).resolves.toBeNull();
    await expect(identity.addMembership(client.id, user.id)).rejects.toMatchObject({
      constraint: 'memberships_one_active_per_pair',
    });
  });

  it('allows one concurrent corporate assignment and preserves history after replacement', async () => {
    const client = await createClient('business');
    const candidates = await Promise.all([createUser(2), createUser(3)]);

    const assignments = await Promise.allSettled(
      candidates.map((user) => identity.addMembership(client.id, user.id)),
    );
    const applied = assignments.filter((result) => result.status === 'fulfilled');
    const rejected = assignments.filter((result) => result.status === 'rejected');
    expect(applied).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      code: '23505',
      constraint: 'memberships_one_active_per_business',
    });

    const previous = applied[0].value;
    const successor = candidates.find((user) => user.id !== previous.userId);
    await expect(postgres.query(
      `INSERT INTO client_identity.memberships (client_id, client_kind, user_id)
       VALUES ($1, 'individual', $2)`, [client.id, successor.id],
    )).rejects.toMatchObject({ code: '23503' });

    const ended = await identity.endMembership(client.id, previous.id);
    const next = await identity.addMembership(client.id, successor.id);
    expect(ended.endedAt.getTime()).toBeGreaterThanOrEqual(previous.startedAt.getTime());
    await expect(identity.endMembership(client.id, previous.id)).resolves.toBeNull();
    await expect(identity.findActiveMembership(client.id, previous.userId)).resolves.toBeNull();
    await expect(identity.findActiveMembership(client.id, successor.id)).resolves.toEqual(next);

    const history = await postgres.query(
      'SELECT id FROM client_identity.memberships WHERE client_id = $1', [client.id],
    );
    expect(history.rows.map(({ id }) => id)).toEqual(expect.arrayContaining([previous.id, next.id]));
    expect(history.rowCount).toBe(2);
  });
});
