import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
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

  async listGrants(actorId: string, userId: string | null, after?: string) {
    const result = await this.postgres.query<{ allowed: boolean; grants: ReviewedGrant[] }>(
      `WITH selected AS (
         SELECT ${grantFields}, u.full_name AS "userName", profile.role_code AS "roleCode"
         FROM auth.staff_profile_grants AS g
         JOIN client_identity.users AS u ON u.id = g.user_id
         JOIN auth.staff_profiles AS profile ON profile.code = g.profile_code
         WHERE ($3::uuid IS NULL OR g.id > $3)
           AND (g.user_id = $2 OR ($2::uuid IS NULL AND g.revoked_at IS NULL AND EXISTS (
             SELECT 1 FROM auth.credentials AS c
             WHERE c.user_id = g.user_id AND c.audience = 'staff'
               AND c.disabled_at IS NULL AND c.bound_email = u.email
           )))
         ORDER BY g.id LIMIT 51
       )
       SELECT EXISTS (${activeAdmin}) AS allowed,
         COALESCE((SELECT json_agg(selected ORDER BY selected.id) FROM selected), '[]') AS grants`,
      [actorId, userId, after],
    );
    const row = result.rows[0]!;
    if (!row.allowed) throw new ForbiddenException();
    return { grants: row.grants.slice(0, 50), nextCursor: row.grants.length > 50 ? row.grants[49]!.id : null };
  }

  async grant(actorId: string, userId: string, profileCode: string, clientId: string | null, decision: Decision): Promise<Grant> {
    if (actorId === userId) throw new ForbiddenException('Self-assignment is forbidden');
    if ((profileCode === 'backoffice_admin.standard') !== (clientId === null)) {
      throw new BadRequestException('Invalid profile scope');
    }

    try {
      const result = await this.postgres.query<{ allowed: boolean; grant: Grant | null }>(
        `WITH admin AS MATERIALIZED (${activeAdmin} FOR SHARE OF g), inserted AS (
           INSERT INTO auth.staff_profile_grants AS g
             (user_id, profile_code, client_id, granted_by, grant_reason, grant_reference)
           SELECT c.user_id, p.code, $4, $1, $5, $6
           FROM auth.credentials AS c
           JOIN auth.staff_profiles AS p ON p.code = $3 AND p.is_standard
           WHERE c.user_id = $2 AND c.audience = 'staff' AND c.disabled_at IS NULL
             AND EXISTS (SELECT 1 FROM admin)
             AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM client_identity.clients WHERE id = $4))
           RETURNING ${grantFields}
         )
         SELECT EXISTS (SELECT 1 FROM admin) AS allowed, (SELECT row_to_json(inserted) FROM inserted) AS grant`,
        [actorId, userId, profileCode, clientId, decision.reason, decision.reference],
      );
      const row = result.rows[0]!;
      if (!row.allowed) throw new ForbiddenException();
      if (!row.grant) throw new BadRequestException('Invalid staff account, profile or scope');
      return row.grant;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new ConflictException('This profile is already assigned');
      }
      throw error;
    }
  }

  async revoke(actorId: string, grantId: string, decision: Decision): Promise<void> {
    const result = await this.postgres.query<{ allowed: boolean; revoked: boolean }>(
      `WITH admin AS MATERIALIZED (${activeAdmin} FOR SHARE OF g), ended AS (
         UPDATE auth.staff_profile_grants
         SET revoked_at = statement_timestamp(), revoked_by = $1, revoke_reason = $3, revoke_reference = $4
         WHERE id = $2 AND user_id <> $1 AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM admin)
         RETURNING id
       )
       SELECT EXISTS (SELECT 1 FROM admin) AS allowed, EXISTS (SELECT 1 FROM ended) AS revoked`,
      [actorId, grantId, decision.reason, decision.reference],
    );
    const row = result.rows[0]!;
    if (!row.allowed) throw new ForbiddenException();
    if (!row.revoked) throw new NotFoundException('Revocable grant not found');
  }
}
