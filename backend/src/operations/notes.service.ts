import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { lockSession, once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { POSTGRES_POOL } from '../infrastructure.js';

@Injectable()
export class OperationNotes {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  private async authorize(db: PoolClient, actor: Actor, clientId: string, operationId: string, write: boolean) {
    await lockSession(db, actor);
    const permissions = ['operation.reference.read', 'operation.note.read'];
    if (write) permissions.push('operation.note.write');
    const { rows } = await db.query<{ permission: string }>(
      `SELECT p.permission FROM auth.staff_profile_grants g
       JOIN auth.staff_profile_permissions p USING (profile_code)
       WHERE g.user_id = $1 AND g.client_id = $2 AND g.revoked_at IS NULL AND p.permission = ANY($3::text[])
       FOR SHARE OF g, p`, [actor.userId, clientId, permissions],
    );
    if (actor.audience !== 'staff' || !permissions.every(name => rows.some(row => row.permission === name))) {
      throw new ForbiddenException();
    }
    const op = await db.query(
      'SELECT 1 FROM operations.customer_operations WHERE id = $1 AND client_id = $2 FOR KEY SHARE',
      [operationId, clientId],
    );
    if (!op.rowCount) throw new NotFoundException();
  }

  read(actor: Actor, clientId: string, operationId: string) {
    return transaction(this.postgres, async db => {
      await this.authorize(db, actor, clientId, operationId, false);
      const { rows: [note] } = await db.query(
        `SELECT content, version, updated_by AS "updatedBy", updated_at AS "updatedAt"
         FROM operations.internal_notes WHERE client_id = $1 AND operation_id = $2`, [clientId, operationId],
      );
      return { operationId, note: note ?? null };
    });
  }

  save(actor: Actor, clientId: string, operationId: string, key: string, version: number, content: string) {
    return transaction(this.postgres, async db => {
      await this.authorize(db, actor, clientId, operationId, true);
      const result = await once(db, actor, key, 'operation.note.save', [clientId, operationId, version, content], async () => {
        const args = [clientId, operationId, content, actor.userId];
        const { rows: [updated] } = version === 0
          ? await db.query(
            `INSERT INTO operations.internal_notes (client_id, operation_id, content, updated_by) VALUES ($1,$2,$3,$4)
             ON CONFLICT DO NOTHING RETURNING version`, args,
          )
          : await db.query(
            `UPDATE operations.internal_notes
             SET content = $3, updated_by = $4, updated_at = clock_timestamp(), version = version + 1
             WHERE client_id = $1 AND operation_id = $2 AND version = $5 RETURNING version`, [...args, version],
          );
        if (!updated) throw new ConflictException();
        return { recordId: operationId, clientId, version: updated.version };
      });
      return { operationId: result.recordId, version: result.version };
    });
  }
}
