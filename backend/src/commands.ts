import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { SessionRequest } from './auth/auth.http.js';
import { digestToken } from './auth/crypto.js';

const keyPattern = /^[A-Za-z0-9_.:-]{16,128}$/;
export const keyHeader = {
  name: 'Idempotency-Key', required: true, schema: { type: 'string', pattern: keyPattern.source },
  description: 'Уникальный ключ команды, например UUID. При повторе сохраните ключ и данные.',
};

export function commandKey(key: unknown): string {
  if (typeof key !== 'string' || !keyPattern.test(key)) throw new BadRequestException();
  return key;
}

export async function transaction<T>(postgres: Pool, work: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await postgres.connect();
  let discard = false;
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    db.release(discard);
  }
}

export function commandActor(req: SessionRequest) {
  return {
    userId: req.session.userId, audience: req.session.audience,
    sessionHash: digestToken(req.sessionToken), requestId: req.res!.locals.requestId as string,
  };
}
export type Actor = ReturnType<typeof commandActor>;

export async function lockSession(db: PoolClient, actor: Actor) {
  const active = await db.query(
    `SELECT 1 FROM auth.sessions s
     JOIN auth.credentials c ON c.user_id = s.user_id AND c.audience = s.audience
     WHERE s.token_hash = $1 AND s.user_id = $2 AND s.audience = $3
       AND s.credential_version = c.version AND s.revoked_at IS NULL AND c.disabled_at IS NULL
       AND s.expires_at > statement_timestamp() AND s.last_seen_at > statement_timestamp() - interval '15 minutes'
     FOR SHARE OF s, c`,
    [actor.sessionHash, actor.userId, actor.audience],
  );
  if (!active.rowCount) throw new UnauthorizedException();
}

interface Receipt {
  recordId: string;
  version?: number | null;
  clientId?: string | null;
}

// Call inside a transaction, after checking current permissions even on a replay.
// Persist stable references only. Never cache a response containing privileged data.
export async function once(
  db: PoolClient, actor: Actor, key: string, action: string, parameters: unknown[],
  write: () => Promise<Receipt>,
): Promise<Receipt> {
  const keyHash = digestToken(commandKey(key));
  const fingerprint = digestToken(JSON.stringify([action, ...parameters]));
  const scope = [actor.userId, actor.audience, keyHash];
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(scope)]);
  const { rows: [receipt] } = await db.query<Receipt & { fingerprint: string }>(
    `SELECT record_id AS "recordId", client_id AS "clientId", version, fingerprint
     FROM api.command_receipts WHERE actor_id = $1 AND audience = $2 AND key_hash = $3`, scope,
  );
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw new ConflictException('Idempotency key already used');
    return receipt;
  }
  const result = await write();
  await db.query(
    `INSERT INTO api.command_receipts
     (actor_id, audience, key_hash, fingerprint, request_id, action, record_id, version, client_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [...scope, fingerprint, actor.requestId, action, result.recordId, result.version, result.clientId],
  );
  return result;
}
