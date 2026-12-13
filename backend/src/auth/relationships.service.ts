import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import type { Period } from '../http/period.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { staffScope } from './client-scope.js';

const eligible = `SELECT 1 FROM auth.staff_profile_grants g
  JOIN auth.staff_profile_permissions p USING (profile_code)
  JOIN auth.credentials c ON c.user_id = g.user_id AND c.audience = 'staff'
  WHERE g.client_id = $1 AND g.revoked_at IS NULL AND c.disabled_at IS NULL
    AND p.permission = 'client.manager.eligible'`;

@Injectable()
export class RelationshipsService {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  view(actor: Actor, clientId: string, after?: string) {
    return transaction(this.pool, async db => {
      await staffScope(db,actor,clientId,['client.read','client.relationships.read']);
      const { rows: [manager] } = await db.query(
        `SELECT d.version,d.manager_id AS "userId",u.full_name AS "fullName",
           EXISTS (${eligible} AND g.user_id = d.manager_id) AS eligible
         FROM client_identity.manager_decisions d LEFT JOIN client_identity.users u ON u.id=d.manager_id
         WHERE d.client_id=$1 ORDER BY d.version DESC LIMIT 1`, [clientId],
      );
      const { rows } = await db.query(
        `SELECT m.id,m.user_id AS "userId",u.full_name AS "fullName",m.started_at AS "startedAt"
         FROM client_identity.memberships m JOIN client_identity.users u ON u.id=m.user_id
         WHERE m.client_id=$1 AND m.ended_at IS NULL AND ($2::uuid IS NULL OR m.id>$2)
         ORDER BY m.id LIMIT 51`, [clientId,after],
      );
      return {
        version: manager?.version ?? 0,
        manager: manager?.userId ? { userId: manager.userId, fullName: manager.fullName, eligible: manager.eligible } : null,
        memberships: rows.slice(0,50), nextCursor: rows.length > 50 ? rows[49].id : null,
      };
    });
  }

  decide(actor: Actor, clientId: string, key: string, managerId: string | null,
    version: number, reason: string, reference: string) {
    return transaction(this.pool, async db => {
      await staffScope(db,actor,clientId,['client.read','client.relationships.read','client.manager.assign']);
      const saved = await once(db, actor, key, 'client.manager.change', [clientId,managerId,version,reason,reference], async () => {
        await db.query('SELECT 1 FROM client_identity.clients WHERE id=$1 FOR UPDATE', [clientId]);
        const { rows: [latest] } = await db.query(
          'SELECT version,manager_id FROM client_identity.manager_decisions WHERE client_id=$1 ORDER BY version DESC LIMIT 1',
          [clientId],
        );
        const previous = latest?.manager_id ?? null;
        if (version !== (latest?.version ?? 0) || previous === managerId) throw new ConflictException();
        if (managerId !== null) {
          const candidate = await db.query(eligible + ' AND g.user_id=$2 FOR SHARE OF g,p,c', [clientId,managerId]);
          if (!candidate.rowCount) throw new BadRequestException();
        }
        const { rows: [decision] } = await db.query(
          `INSERT INTO client_identity.manager_decisions
           (client_id,manager_id,previous_manager_id,decided_by,reason,reference,version)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [clientId,managerId,previous,actor.userId,reason,reference,version+1],
        );
        return { recordId: decision.id, clientId, version: version+1 };
      });
      return { decisionId: saved.recordId, version: saved.version };
    });
  }

  history(actor: Actor, clientId: string, dates: Period, after?: string) {
    return transaction(this.pool, async db => {
      await staffScope(db,actor,clientId,['client.read','client.relationships.read','client.manager.assign']);
      const { rows } = await db.query(
        `SELECT id,version,manager_id AS "managerId",previous_manager_id AS "previousManagerId",
          decided_by AS "decidedBy",recorded_at AS "recordedAt",reason,reference
         FROM client_identity.manager_decisions
         WHERE client_id=$1 AND ($2::timestamptz IS NULL OR recorded_at >= $2)
           AND ($3::timestamptz IS NULL OR recorded_at < $3)
           AND ($4::uuid IS NULL OR version < (SELECT version FROM client_identity.manager_decisions WHERE id=$4 AND client_id=$1))
         ORDER BY version DESC LIMIT 51`, [clientId,dates.start,dates.end,after],
      );
      return { decisions: rows.slice(0,50), nextCursor: rows.length > 50 ? rows[49].id : null };
    });
  }
}
