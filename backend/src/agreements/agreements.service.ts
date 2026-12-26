import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { lockSession, once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { POSTGRES_POOL } from '../infrastructure.js';

export const categories = ['terms', 'disclosure', 'risk_warning'] as const;
interface Publication {
  membershipId: string;
  code: string;
  category: (typeof categories)[number];
  version: string;
  locale: string;
  title: string;
  content: string;
  approvalReference: string;
  replaces?: string;
}

const summary = `
  d.id, d.code, d.category, d.version, d.locale, d.title, d.sha256, d.issued_at AS "issuedAt",
  a.accepted_at AS "acceptedAt", d.replaces,
  NOT EXISTS (SELECT 1 FROM agreements.documents n WHERE n.replaces = d.id
    AND n.membership_id = d.membership_id AND n.code = d.code) AS current`;

@Injectable()
export class AgreementsService {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  // Internal onboarding boundary only. Applicability and approval come from the issuing process.
  async issue(input: Publication): Promise<{ id: string; sha256: string }> {
    const { membershipId, code, category, version, locale, title, content, approvalReference, replaces } = input;
    if (!categories.includes(category) || !/^[a-z][a-z0-9_.-]{0,63}$/.test(code) ||
        !/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(locale) || locale.length > 35 ||
        [version, title, content, approvalReference].some(v => !v.trim() || !v.isWellFormed() || v.includes('\0')) ||
        title.length > 240 || version.length > 64 || approvalReference.length > 200 || Buffer.byteLength(content) > 262144) {
      throw new BadRequestException();
    }
    const hash = createHash('sha256').update(content).digest('hex');
    return transaction(this.postgres, async db => {
      const link = await db.query('SELECT 1 FROM client_identity.memberships WHERE id = $1 AND ended_at IS NULL AND client_kind=\'individual\' FOR UPDATE', [membershipId]);
      if (!link.rowCount) throw new NotFoundException();
      const args = [membershipId, code, category, version, locale, title, hash, approvalReference, replaces];
      const { rows: [existing] } = await db.query(
        `SELECT id, sha256 FROM agreements.documents
         WHERE membership_id = $1 AND code = $2 AND category = $3 AND version = $4 AND locale = $5
           AND title = $6 AND sha256 = $7 AND approval_reference = $8 AND replaces IS NOT DISTINCT FROM $9::uuid`, args,
      );
      if (existing) return existing;
      const { rows: [issued] } = await db.query(
        `INSERT INTO agreements.documents
           (membership_id, code, category, version, locale, title, sha256, approval_reference, replaces, content)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
         WHERE $9::uuid IS NULL OR EXISTS (
           SELECT 1 FROM agreements.documents WHERE id = $9 AND membership_id = $1 AND code = $2 AND category = $3
         ) ON CONFLICT DO NOTHING RETURNING id, sha256`, [...args, content],
      );
      if (!issued) throw new ConflictException();
      return issued;
    });
  }

  private async scoped<T>(actor: Actor, clientId: string, work: (db: PoolClient, membershipId: string) => Promise<T>) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    return transaction(this.postgres, async db => {
      await lockSession(db, actor);
      const { rows: [link] } = await db.query(
        `SELECT id FROM client_identity.memberships
         WHERE client_id = $1 AND user_id = $2 AND ended_at IS NULL AND client_kind = 'individual' FOR SHARE`,
        [clientId, actor.userId],
      );
      if (!link) throw new ForbiddenException();
      return work(db, link.id);
    });
  }

  list(actor: Actor, clientId: string, after?: string) {
    return this.scoped(actor, clientId, async (db, membershipId) => {
      const { rows } = await db.query(
        `SELECT ${summary} FROM agreements.documents d LEFT JOIN agreements.acceptances a ON a.document_id = d.id
         WHERE d.membership_id = $1 AND ($2::uuid IS NULL OR (d.issued_at,d.id) < (
           SELECT issued_at,id FROM agreements.documents WHERE id=$2 AND membership_id=$1
         )) ORDER BY d.issued_at DESC, d.id DESC LIMIT 51`, [membershipId, after],
      );
      return { documents: rows.slice(0,50), nextCursor: rows.length > 50 ? rows[49].id : null };
    });
  }

  read(actor: Actor, clientId: string, documentId: string) {
    return this.scoped(actor, clientId, async (db, membershipId) => {
      const { rows: [document] } = await db.query(
        `SELECT ${summary}, d.content FROM agreements.documents d LEFT JOIN agreements.acceptances a ON a.document_id = d.id
         WHERE d.membership_id = $1 AND d.id = $2`, [membershipId, documentId],
      );
      if (!document) throw new NotFoundException();
      return document;
    });
  }

  acceptance(actor: Actor, clientId: string, documentId: string) {
    return this.scoped(actor, clientId, async (db, membershipId) => {
      const { rows: [proof] } = await db.query(
        `SELECT d.id AS "documentId", d.version, d.sha256, a.request_id AS "requestId", a.accepted_at AS "acceptedAt"
         FROM agreements.documents d JOIN agreements.acceptances a ON a.document_id = d.id
         WHERE d.membership_id = $1 AND d.id = $2`, [membershipId, documentId],
      );
      if (!proof) throw new NotFoundException();
      return proof;
    });
  }

  accept(actor: Actor, clientId: string, documentId: string, version: string, hash: string, key: string) {
    return this.scoped(actor, clientId, async (db, membershipId) => {
      await once(db, actor, key, 'agreement.accept', [membershipId, documentId, version, hash], async () => {
        const { rows: [document] } = await db.query(
          `SELECT ${summary} FROM agreements.documents d LEFT JOIN agreements.acceptances a ON a.document_id = d.id
           WHERE d.membership_id = $1 AND d.id = $2`, [membershipId, documentId],
        );
        if (!document) throw new NotFoundException();
        if (!document.current || document.version !== version || document.sha256 !== hash) throw new ConflictException();
        const saved = await db.query(
          'INSERT INTO agreements.acceptances(document_id, request_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [documentId, actor.requestId],
        );
        if (!saved.rowCount) throw new ConflictException();
        return { recordId: documentId, clientId };
      });
      const { rows: [proof] } = await db.query(
        `SELECT document_id AS "documentId", request_id AS "requestId", accepted_at AS "acceptedAt"
         FROM agreements.acceptances WHERE document_id = $1`, [documentId],
      );
      if (!proof) throw new ConflictException();
      return { ...proof, version, sha256: hash };
    });
  }
}
