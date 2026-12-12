import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { lockSession, once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { digestToken } from './crypto.js';
import type { Pool, PoolClient } from 'pg';
import type { Period } from '../http/period.js';
import type { Client } from '../client-identity/client-identity.service.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import type { Session } from './auth.service.js';

interface Decision {
  reason: string;
  reference: string;
}

interface Grant {
  id: string;
  userId: string;
  profileCode: string;
  clientId: string | null;
  grantedAt: string;
  grantedBy: string | null;
  grantReason: string;
  grantReference: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  revokeReference: string | null;
}

interface ReviewedGrant extends Grant {
  userName: string;
  roleCode: string;
}

const grantFields = `
  g.id, g.user_id AS "userId", g.profile_code AS "profileCode", g.client_id AS "clientId",
  g.granted_at AS "grantedAt", g.granted_by AS "grantedBy", g.grant_reason AS "grantReason",
  g.grant_reference AS "grantReference", g.revoked_at AS "revokedAt", g.revoked_by AS "revokedBy",
  g.revoke_reason AS "revokeReason", g.revoke_reference AS "revokeReference"
`;

const activeAdmin = `
  SELECT g.id
  FROM auth.staff_profile_grants AS g
  JOIN auth.staff_profile_permissions AS p ON p.profile_code = g.profile_code
  WHERE g.user_id = $1 AND g.client_id IS NULL
    AND g.revoked_at IS NULL AND p.permission = 'staff_access.manage'
`;

@Injectable()
export class AccessService {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  async ownClients(session: Session, after?: string) {
    if (session.audience !== 'customer') throw new ForbiddenException();
    const { rows } = await this.postgres.query<Client>(
      `SELECT c.id, c.kind, c.display_name AS "displayName", c.lifecycle_status AS "lifecycleStatus", c.created_at AS "createdAt"
       FROM client_identity.clients c JOIN client_identity.memberships m ON m.client_id = c.id
       WHERE m.user_id = $1 AND m.ended_at IS NULL AND ($2::uuid IS NULL OR c.id > $2)
       ORDER BY c.id LIMIT 51`, [session.userId, after],
    );
    return { clients: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49]!.id : null };
  }

  async readClient(session: Session, clientId: string): Promise<Client> {
    const access = session.audience === 'customer'
      ? `SELECT 1 FROM client_identity.memberships AS m
         WHERE m.client_id = c.id AND m.user_id = $2 AND m.ended_at IS NULL`
      : `SELECT 1 FROM auth.staff_profile_grants AS g
         JOIN auth.staff_profile_permissions AS p ON p.profile_code = g.profile_code
         WHERE g.user_id = $2 AND g.client_id = c.id AND g.revoked_at IS NULL AND p.permission = 'client.read'`;
    const { rows: [client] } = await this.postgres.query<Client>(
      `SELECT c.id, c.kind, c.display_name AS "displayName",
              c.lifecycle_status AS "lifecycleStatus", c.created_at AS "createdAt"
       FROM client_identity.clients AS c
       WHERE c.id = $1 AND EXISTS (${access})`,
      [clientId, session.userId],
    );
    if (!client) throw new ForbiddenException();
    return client;
  }

  async listGrants(actorId: string, userId: string | null, dates: Period, after?: string) {
    const result = await this.postgres.query<{ allowed: boolean; grants: ReviewedGrant[] }>(
      `WITH selected AS (
         SELECT ${grantFields}, u.full_name AS "userName", profile.role_code AS "roleCode"
         FROM auth.staff_profile_grants AS g
         JOIN client_identity.users AS u ON u.id = g.user_id
         JOIN auth.staff_profiles AS profile ON profile.code = g.profile_code
         WHERE ($3::uuid IS NULL OR g.id > $3)
           AND ($4::timestamptz IS NULL OR g.granted_at >= $4) AND ($5::timestamptz IS NULL OR g.granted_at < $5)
           AND (g.user_id = $2 OR ($2::uuid IS NULL AND g.revoked_at IS NULL AND EXISTS (
             SELECT 1 FROM auth.credentials AS c
             WHERE c.user_id = g.user_id AND c.audience = 'staff'
               AND c.disabled_at IS NULL AND c.bound_email = u.email
           )))
         ORDER BY g.id LIMIT 51
       )
       SELECT EXISTS (${activeAdmin}) AS allowed,
         COALESCE((SELECT json_agg(selected ORDER BY selected.id) FROM selected), '[]') AS grants`,
      [actorId, userId, after, dates.start, dates.end],
    );
    const row = result.rows[0]!;
    if (!row.allowed) throw new ForbiddenException();
    return { grants: row.grants.slice(0, 50), nextCursor: row.grants.length > 50 ? row.grants[49]!.id : null };
  }

  private async asAdmin<T>(actor: Actor, work: (db: PoolClient) => Promise<T>) {
    return transaction(this.postgres, async (db) => {
      await lockSession(db, actor);
      const admin = await db.query(activeAdmin + ' FOR SHARE OF g', [actor.userId]);
      if (actor.audience !== 'staff' || !admin.rowCount) throw new ForbiddenException();
      return work(db);
    });
  }

  async grant(actor: Actor, userId: string, profileCode: string, clientId: string | null, decision: Decision, key?: string): Promise<Grant> {
    if (actor.userId === userId) throw new ForbiddenException();
    if ((profileCode === 'backoffice_admin.standard') !== (clientId === null)) throw new BadRequestException();
    const scope = ['grant', userId, profileCode, clientId, decision.reference];
    return this.asAdmin(actor, async (db) => {
      const { recordId } = await once(db, actor, key ?? digestToken(JSON.stringify(scope)), 'access.grant',
        [userId, profileCode, clientId, decision.reason, decision.reference], async () => {
          const { rows: [target] } = await db.query(
            `SELECT 1 FROM auth.credentials c JOIN auth.staff_profiles p ON p.code = $2 AND p.is_standard
             WHERE c.user_id = $1 AND c.audience = 'staff' AND c.disabled_at IS NULL
               AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM client_identity.clients WHERE id = $3))
             FOR SHARE OF c`, [userId, profileCode, clientId],
          );
          if (!target) throw new BadRequestException();
          const { rows: [created] } = await db.query<{ id: string }>(
            `INSERT INTO auth.staff_profile_grants
               (user_id, profile_code, client_id, granted_by, grant_reason, grant_reference)
             VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
            [userId, profileCode, clientId, actor.userId, decision.reason, decision.reference],
          );
          if (!created) throw new ConflictException();
          return { recordId: created.id, clientId };
        });
      const { rows: [grant] } = await db.query<Grant>(
        `SELECT ${grantFields} FROM auth.staff_profile_grants g WHERE id = $1`, [recordId],
      );
      if (!grant) throw new ConflictException();
      // The same grant may have been revoked since the original action. Never reactivate it.
      return grant;
    });
  }

  async revoke(actor: Actor, grantId: string, decision: Decision, key?: string): Promise<void> {
    const fallback = digestToken(JSON.stringify(['revoke', grantId, decision.reference]));
    await this.asAdmin(actor, async (db) => {
      await once(db, actor, key ?? fallback, 'access.revoke', [grantId, decision.reason, decision.reference], async () => {
        const { rows: [ended] } = await db.query(
          `UPDATE auth.staff_profile_grants
           SET revoked_at = statement_timestamp(), revoked_by = $1, revoke_reason = $3, revoke_reference = $4
           WHERE id = $2 AND user_id <> $1 AND revoked_at IS NULL RETURNING client_id`,
          [actor.userId, grantId, decision.reason, decision.reference],
        );
        if (!ended) throw new NotFoundException();
        return { recordId: grantId, clientId: ended.client_id };
      });
    });
  }
}
