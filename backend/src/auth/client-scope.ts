import { ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { lockSession } from '../commands.js';
import type { Actor } from '../commands.js';

// Hold both the grant and its permission until the protected work has finished.
export async function staffScope(db: PoolClient, actor: Actor, clientId: string, permissions: string[]) {
  if (actor.audience !== 'staff' || !permissions.length) throw new ForbiddenException();
  await lockSession(db, actor);
  const { rows } = await db.query<{ permission: string }>(
    `SELECT p.permission FROM auth.staff_profile_grants g
     JOIN auth.staff_profile_permissions p USING (profile_code)
     WHERE g.user_id = $1 AND g.client_id = $2 AND g.revoked_at IS NULL
       AND p.permission = ANY($3::text[]) FOR SHARE OF g,p`,
    [actor.userId,clientId,permissions],
  );
  if (!permissions.every(p => rows.some(row => row.permission === p))) throw new ForbiddenException();
}

export async function customerScope(db: PoolClient, actor: Actor, clientId: string): Promise<string> {
  if (actor.audience !== 'customer') throw new ForbiddenException();
  await lockSession(db, actor);
  const { rows: [membership] } = await db.query<{ id: string }>(
    `SELECT id FROM client_identity.memberships
     WHERE client_id=$1 AND user_id=$2 AND ended_at IS NULL FOR SHARE`,
    [clientId,actor.userId],
  );
  if (!membership) throw new ForbiddenException();
  return membership.id;
}
