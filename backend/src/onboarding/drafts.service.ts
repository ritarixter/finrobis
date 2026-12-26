import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool,PoolClient } from 'pg';
import { customerScope } from '../auth/client-scope.js';
import type { ClientKind } from '../client-identity/client-identity.service.js';
import { once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { APP_CONFIG } from '../config.js';
import type { AppConfig } from '../config.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { decrypt, encrypt } from '../key-management/envelope.js';
import type { Sealed } from '../key-management/envelope.js';
import { draftBinding } from './protection.js';
import type { DraftMeta } from './protection.js';
import { byKind, parseSection } from './sections.js';

type Revision = DraftMeta & Sealed & { savedAt: Date };
const columns = `id,client_id AS "clientId",membership_id AS "membershipId",section,revision,
  saved_by AS "savedBy",saved_at AS "savedAt",key_id AS "keyId",wrapped_key AS "wrappedKey",ciphertext`;

@Injectable()
export class DraftsService {
  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool,@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private get keys() {
    if (!this.config.onboarding) throw new ServiceUnavailableException();
    return this.config.onboarding;
  }

  private async scope(db: PoolClient, actor: Actor, clientId: string) {
    const membershipId = await customerScope(db,actor,clientId);
    const { rows: [client] } = await db.query<{ kind: ClientKind }>(
      "SELECT kind FROM client_identity.clients WHERE id=$1 AND lifecycle_status='onboarding' FOR SHARE",
      [clientId],
    );
    if (!client) throw new ForbiddenException();
    return { membershipId, kind: client.kind };
  }

  read(actor: Actor, clientId: string) {
    return transaction(this.db,async db => {
      const { membershipId,kind } = await this.scope(db,actor,clientId);
      const keys = this.keys;
      const { rows } = await db.query<Revision>(
        `SELECT latest.* FROM unnest($2::text[]) AS wanted(name)
         CROSS JOIN LATERAL (SELECT ${columns} FROM onboarding.draft_revisions
            WHERE membership_id=$1 AND section=wanted.name ORDER BY revision DESC LIMIT 1) latest
         ORDER BY latest.section`, [membershipId,byKind[kind]],
      );
      const sections = rows.map(row => {
        const bytes = decrypt(row,keys,draftBinding(row));
        try {
          return { section: row.section,revision: row.revision,savedAt: row.savedAt,values: JSON.parse(bytes.toString('utf8')) };
        } finally {
          bytes.fill(0);
        }
      });
      return { kind,allowedSections: byKind[kind],sections };
    });
  }

  summary(actor: Actor, clientId: string) {
    return transaction(this.db,async db => {
      const { membershipId,kind } = await this.scope(db,actor,clientId);
      const { rows } = await db.query<{ section: string; revision: number; savedAt: Date | null }>(
        `SELECT wanted.name AS section,COALESCE(latest.revision,0) AS revision,latest.saved_at AS "savedAt"
         FROM unnest($3::text[]) WITH ORDINALITY AS wanted(name,position)
         LEFT JOIN LATERAL (
           SELECT revision,saved_at FROM onboarding.draft_revisions
           WHERE client_id=$1 AND membership_id=$2 AND section=wanted.name
           ORDER BY revision DESC LIMIT 1
         ) latest ON true
         ORDER BY wanted.position`, [clientId,membershipId,byKind[kind]],
      );
      return { sections: rows };
    });
  }

  readSection(actor: Actor, clientId: string, name: string) {
    return transaction(this.db,async db => {
      const { membershipId,kind } = await this.scope(db,actor,clientId);
      const section = byKind[kind].find(candidate => candidate === name);
      if (!section) throw new BadRequestException();
      const { rows: [row] } = await db.query<Revision>(
        `SELECT ${columns} FROM onboarding.draft_revisions
         WHERE client_id=$1 AND membership_id=$2 AND section=$3
         ORDER BY revision DESC LIMIT 1`, [clientId,membershipId,section],
      );
      if (!row) throw new NotFoundException();
      const bytes = decrypt(row,this.keys,draftBinding(row));
      try {
        return { section: row.section,revision: row.revision,savedAt: row.savedAt,values: JSON.parse(bytes.toString('utf8')) };
      } finally {
        bytes.fill(0);
      }
    });
  }

  async save(actor: Actor, clientId: string, key: string, name: unknown, revision: number, values: unknown) {
    const { section,plain } = parseSection(name,values);
    try {
      return await transaction(this.db,async db => {
        const { membershipId,kind } = await this.scope(db,actor,clientId);
        if (!byKind[kind].includes(section)) throw new BadRequestException();
        const keys = this.keys;
        // Keep even a hash of low-entropy answers out of the receipt. Check
        // repeated submissions against the exact encrypted revision instead.
        const saved = await once(db,actor,key,'onboarding.save',[clientId,membershipId,section,revision],async () => {
          const meta = { id: randomUUID(),clientId,membershipId,section,revision: revision+1,savedBy: actor.userId };
          const sealed = encrypt(plain,keys,draftBinding(meta));
          const inserted = await db.query(
            `INSERT INTO onboarding.draft_revisions
             (id,client_id,membership_id,section,revision,saved_by,key_id,wrapped_key,ciphertext)
             SELECT $1,$2,$3,$4,$5::integer+1,$6,$7,$8,$9
             WHERE $5=(SELECT COALESCE(max(revision),0) FROM onboarding.draft_revisions WHERE membership_id=$3 AND section=$4)
             ON CONFLICT DO NOTHING`,
            [meta.id,clientId,membershipId,section,revision,actor.userId,sealed.keyId,sealed.wrappedKey,sealed.ciphertext],
          );
          if (!inserted.rowCount) throw new ConflictException();
          return { clientId,recordId: meta.id,version: meta.revision };
        });
        const { rows: [original] } = await db.query<Revision>(
          `SELECT ${columns} FROM onboarding.draft_revisions WHERE id=$1 AND membership_id=$2`,
          [saved.recordId,membershipId],
        );
        if (!original) throw new ConflictException();
        const bytes = decrypt(original,keys,draftBinding(original));
        try {
          if (!plain.equals(bytes)) throw new ConflictException();
        } finally {
          bytes.fill(0);
        }
        return { revisionId: original.id,section,revision: original.revision,savedAt: original.savedAt };
      });
    } finally {
      plain.fill(0);
    }
  }
}
