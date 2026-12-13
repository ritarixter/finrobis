import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { sealTotp } from '../auth/crypto.js';
import { transaction } from '../commands.js';
import type { AppConfig } from '../config.js';
import { rewrapFile } from '../documents/crypto.js';
import type { DocumentPolicy, Envelope } from '../documents/crypto.js';
import { draftBinding } from '../onboarding/protection.js';
import type { DraftMeta } from '../onboarding/protection.js';
import { rewrap } from './envelope.js';
import type { KeyRing, WrappedKey } from './envelope.js';
import { readTotp,totpKeyId } from './totp.js';

export type Purpose = 'totp' | 'documents' | 'onboarding';

async function change(db: PoolClient, batchId: string, recordId: string, purpose: string,
  before: string | null, after: string, reference: string) {
  await db.query(
    `INSERT INTO api.key_changes(batch_id,target_id,purpose,previous_key_id,active_key_id,decision_reference)
     VALUES ($1,$2,$3,$4,$5,$6)`, [batchId,recordId,purpose,before,after,reference],
  );
}

async function rotateTotp(db: PoolClient, batchId: string, keys: Buffer[], reference: string, userIds?: string[]) {
  const active = keys[0]!;
  const nextId = totpKeyId(active);
  const { rows } = await db.query(
    `SELECT user_id,audience,totp_key_id,totp_secret FROM auth.credentials WHERE totp_key_id IS DISTINCT FROM $1
     AND ($2::uuid[] IS NULL OR user_id=ANY($2)) ORDER BY user_id,audience LIMIT 100 FOR UPDATE`, [nextId,userIds],
  );
  for (const row of rows) {
    const context = row.audience + ':' + row.user_id;
    const secret = readTotp(row.totp_secret,context,row.totp_key_id,keys);
    await db.query(
      'UPDATE auth.credentials SET totp_secret=$3,totp_key_id=$4 WHERE user_id=$1 AND audience=$2',
      [row.user_id,row.audience,sealTotp(secret,active,context),nextId],
    );
    await change(db,batchId,row.user_id,row.audience,row.totp_key_id,nextId,reference);
  }
  return rows.length;
}

async function rotateDocuments(db: PoolClient, batchId: string, policy: DocumentPolicy, reference: string, userIds?: string[]) {
  const { rows } = await db.query<Omit<Envelope,'ciphertext'>>(
    `SELECT id,client_id AS "clientId",request_id AS "requestId",revision,media_type AS "mediaType",
      digest,key_id AS "keyId",wrapped_key AS "wrappedKey"
     FROM documents.files WHERE key_id<>$1 AND ($2::uuid[] IS NULL OR uploaded_by=ANY($2))
     ORDER BY id LIMIT 100 FOR UPDATE`, [policy.active,userIds],
  );
  for (const file of rows) {
    await db.query('UPDATE documents.files SET key_id=$2,wrapped_key=$3 WHERE id=$1',
      [file.id,policy.active,rewrapFile(file,policy)]);
    await change(db,batchId,file.id,'document',file.keyId,policy.active,reference);
  }
  return rows.length;
}

async function rotateDrafts(db: PoolClient, batchId: string, ring: KeyRing, reference: string, userIds?: string[]) {
  const { rows } = await db.query<DraftMeta & WrappedKey>(
    `SELECT id,client_id AS "clientId",membership_id AS "membershipId",section,revision,saved_by AS "savedBy",
      key_id AS "keyId",wrapped_key AS "wrappedKey" FROM onboarding.draft_revisions
     WHERE key_id<>$1 AND ($2::uuid[] IS NULL OR saved_by=ANY($2)) ORDER BY id LIMIT 100 FOR UPDATE`, [ring.active,userIds],
  );
  for (const row of rows) {
    await db.query('UPDATE onboarding.draft_revisions SET key_id=$2,wrapped_key=$3 WHERE id=$1',
      [row.id,ring.active,rewrap(row,ring,draftBinding(row))]);
    await change(db,batchId,row.id,'onboarding',row.keyId,ring.active,reference);
  }
  return rows.length;
}

export async function rotate(pool: Pool, config: AppConfig, purpose: Purpose, reference?: string, userIds?: string[]) {
  const key = config.authTotpKey;
  const policy = config.documents;
  const active = purpose === 'totp' ? key && totpKeyId(key) : purpose === 'documents' ? policy?.active : config.onboarding?.active;
  if (!active || (reference !== undefined && !/^[A-Za-z0-9_.:-]{1,128}$/.test(reference))) {
    throw new Error('Invalid key rotation settings');
  }
  return transaction(pool, async db => {
    const batchId = randomUUID();
    let changed = 0;
    if (reference) {
      // Serialize batches for a single purpose. Never partially migrate a failed batch.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', ['rotation:' + purpose]);
      changed = purpose === 'totp'
        ? await rotateTotp(db,batchId,[key!,...config.previousTotpKeys],reference,userIds)
        : purpose === 'documents' ? await rotateDocuments(db,batchId,policy!,reference,userIds)
          : await rotateDrafts(db,batchId,config.onboarding!,reference,userIds);
    }
    const { rows: [inventory] } = await db.query(purpose === 'totp'
      ? 'SELECT count(*)::integer AS remaining FROM auth.credentials WHERE totp_key_id IS DISTINCT FROM $1 AND ($2::uuid[] IS NULL OR user_id=ANY($2))'
      : purpose === 'documents' ? 'SELECT count(*)::integer AS remaining FROM documents.files WHERE key_id<>$1 AND ($2::uuid[] IS NULL OR uploaded_by=ANY($2))'
        : 'SELECT count(*)::integer AS remaining FROM onboarding.draft_revisions WHERE key_id<>$1 AND ($2::uuid[] IS NULL OR saved_by=ANY($2))',[active,userIds]);
    return { purpose,mode: reference ? 'apply' : 'status',batchId: changed ? batchId : null,
      changed,remaining: inventory.remaining as number };
  });
}
