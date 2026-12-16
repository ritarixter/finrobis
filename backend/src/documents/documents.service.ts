import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Request } from 'express';
import { customerScope, staffScope } from '../auth/client-scope.js';
import { once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { APP_CONFIG } from '../config.js';
import type { AppConfig } from '../config.js';
import type { Period } from '../http/period.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { decryptFile, encryptFile, sha256 } from './crypto.js';
import type { Envelope } from './crypto.js';
import { DocumentIntake } from './intake.js';

export const categories = ['identity','address','company','authority','tax','other'];
export const statuses = ['requested','quarantined','clean','blocked'];

const overview = `
  SELECT r.id,r.category,r.requested_at AS "requestedAt",r.membership_id AS "membershipId",
         COALESCE(f.revision,0) AS revision, f.uploaded_at AS "uploadedAt", f.id AS "fileId",
         CASE WHEN f.id IS NULL THEN 'requested' ELSE COALESCE(v.outcome,'quarantined') END AS status
  FROM documents.requests r
  LEFT JOIN LATERAL (SELECT id,revision,uploaded_at FROM documents.files WHERE request_id=r.id
                     ORDER BY revision DESC LIMIT 1) f ON true
  LEFT JOIN documents.verdicts v ON v.file_id=f.id`;

@Injectable()
export class DocumentsService {
  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool, @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DocumentIntake) private readonly intake: DocumentIntake) {}

  private get policy() {
    if (!this.config.documents) throw new ServiceUnavailableException();
    return this.config.documents;
  }

  async request(actor: Actor, clientId: string, key: string, membershipId: string, category: string, reference: string) {
    if (!categories.includes(category)) throw new BadRequestException();
    return transaction(this.db, async db => {
      await staffScope(db,actor,clientId,['document.request','document.metadata.read']);
      const policy = this.policy;
      const link = await db.query(
        'SELECT 1 FROM client_identity.memberships WHERE client_id=$1 AND id=$2 AND ended_at IS NULL FOR SHARE',
        [clientId,membershipId],
      );
      if (!link.rowCount) throw new NotFoundException();
      const saved = await once(db,actor,key,'document.request',[clientId,membershipId,category,reference],async () => {
        const { rows: [row] } = await db.query(
          `INSERT INTO documents.requests(client_id,membership_id,category,decision_reference,requested_by)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
          [clientId,membershipId,category,reference,actor.userId],
        );
        if (!row) throw new ConflictException();
        return { clientId,recordId: row.id };
      });
      return { documentRequestId: saved.recordId, formats: policy.formats, maxBytes: policy.maxBytes };
    });
  }

  private async scope(db: PoolClient, actor: Actor, clientId: string, download = false) {
    if (actor.audience === 'customer') return customerScope(db,actor,clientId);
    const permissions = ['document.metadata.read'];
    if (download) permissions.push('document.download');
    await staffScope(db,actor,clientId,permissions);
    return null;
  }

  list(actor: Actor, clientId: string, dates: Period, status?: string, after?: string) {
    if (status !== undefined && !statuses.includes(status)) throw new BadRequestException();
    return transaction(this.db, async db => {
      const membership = await this.scope(db,actor,clientId);
      const { rows } = await db.query(
        `WITH visible AS NOT MATERIALIZED (${overview}
           WHERE r.client_id=$1 AND ($2::uuid IS NULL OR r.membership_id=$2))
         SELECT * FROM visible WHERE ($3::text IS NULL OR status=$3)
           AND ($4::timestamptz IS NULL OR "requestedAt">=$4)
           AND ($5::timestamptz IS NULL OR "requestedAt"<$5)
           AND ($6::uuid IS NULL OR ("requestedAt",id)<(SELECT "requestedAt",id FROM visible WHERE id=$6))
         ORDER BY "requestedAt" DESC,id DESC LIMIT 51`,
        [clientId,membership,status,dates.start,dates.end,after],
      );
      const policy = this.config.documents;
      return {
        requests: rows.slice(0,50), nextCursor: rows.length>50 ? rows[49].id : null,
        formats: policy?.formats ?? [], maxBytes: policy?.maxBytes ?? 0,
      };
    });
  }

  getRequest(actor: Actor, clientId: string, documentRequestId: string) {
    return transaction(this.db, async db => {
      const membership = await this.scope(db,actor,clientId);
      const { rows: [row] } = await db.query(
        `${overview}
         WHERE r.client_id=$1 AND r.id=$2 AND ($3::uuid IS NULL OR r.membership_id=$3)`,
        [clientId,documentRequestId,membership],
      );
      if (!row) throw new NotFoundException();
      return row;
    });
  }

  versions(actor: Actor, clientId: string, requestId: string, after?: string) {
    return transaction(this.db, async db => {
      const membership = await this.scope(db,actor,clientId);
      await this.requireRequest(db,clientId,requestId,membership);
      const { rows } = await db.query(
        `SELECT f.id,f.revision,f.media_type AS "mediaType",f.size_bytes AS "sizeBytes",
           f.uploaded_at AS "uploadedAt",COALESCE(v.outcome,'quarantined') AS status
         FROM documents.files f LEFT JOIN documents.verdicts v ON f.id=v.file_id
         WHERE f.client_id=$1 AND f.request_id=$2 AND ($3::uuid IS NULL OR f.revision < (
            SELECT revision FROM documents.files WHERE request_id=$2 AND id=$3))
         ORDER BY f.revision DESC LIMIT 51`, [clientId,requestId,after],
      );
      return { files: rows.slice(0,50), nextCursor: rows.length>50 ? rows[49].id : null };
    });
  }

  private async requireRequest(db: PoolClient, clientId: string, requestId: string, membership: string | null, write=false) {
    const found = await db.query(
      `SELECT 1 FROM documents.requests WHERE client_id=$1 AND id=$2 AND ($3::uuid IS NULL OR membership_id=$3)
       ${write ? 'FOR UPDATE' : 'FOR SHARE'}`, [clientId,requestId,membership],
    );
    if (!found.rowCount) throw new NotFoundException();
  }

  async upload(actor: Actor, clientId: string, requestId: string, revision: number, key: string, req: Request) {
    const policy = this.policy;
    // Do not keep locks or a database connection while the body is in transit.
    await transaction(this.db, async db => {
      const membership = await customerScope(db,actor,clientId);
      await this.requireRequest(db,clientId,requestId,membership);
    });
    return this.intake.receive(req,policy,async (bytes,mediaType) => {
      const digest = sha256(bytes);
      return transaction(this.db, async db => {
        const membership = await customerScope(db,actor,clientId);
        await this.requireRequest(db,clientId,requestId,membership,true);
        const saved = await once(db,actor,key,'document.upload',[clientId,requestId,revision,digest],async () => {
          const { rows: [latest] } = await db.query(
            `SELECT f.revision,v.outcome FROM documents.files f LEFT JOIN documents.verdicts v ON f.id=v.file_id
             WHERE f.request_id=$1 ORDER BY revision DESC LIMIT 1`, [requestId],
          );
          if ((latest?.revision ?? 0) !== revision || (latest && !latest.outcome)) throw new ConflictException();
          const id = randomUUID();
          const sealed = encryptFile({ id,clientId,requestId,revision: revision+1,mediaType,digest },bytes,policy);
          await db.query(
            `INSERT INTO documents.files(id,client_id,request_id,revision,uploaded_by,media_type,size_bytes,digest,
              ciphertext,key_id,wrapped_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [id,clientId,requestId,revision+1,actor.userId,mediaType,bytes.length,digest,
              sealed.ciphertext,sealed.keyId,sealed.wrappedKey],
          );
          return { recordId: id, clientId, version: revision+1 };
        });
        return { fileId: saved.recordId, revision: saved.version };
      });
    });
  }

  download(actor: Actor, clientId: string, fileId: string) {
    return transaction(this.db, async db => {
      const membership = await this.scope(db,actor,clientId,true);
      const { rows: [file] } = await db.query<Envelope>(
        `SELECT f.id,f.client_id AS "clientId",f.request_id AS "requestId", f.revision,f.media_type AS "mediaType",
                f.digest,f.key_id AS "keyId",f.wrapped_key AS "wrappedKey",f.ciphertext
         FROM documents.files f JOIN documents.requests r ON f.request_id=r.id
         JOIN documents.verdicts v ON v.file_id=f.id AND v.outcome='clean'
         WHERE f.client_id=$1 AND f.id=$2 AND ($3::uuid IS NULL OR r.membership_id=$3)
         FOR SHARE OF f,v`, [clientId,fileId,membership],
      );
      if (!file) throw new NotFoundException();
      const content = decryptFile(file,this.policy);
      await db.query(
        `INSERT INTO api.audit_events(request_id,actor_id,audience,client_id,action,record_id,result)
         VALUES ($1,$2,$3,$4,'document.download',$5,'success')`, [actor.requestId,actor.userId,actor.audience,clientId,fileId],
      );
      return content;
    });
  }
}
