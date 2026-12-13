import type { Pool } from 'pg';
import { transaction } from '../commands.js';
import { decryptFile } from './crypto.js';
import type { DocumentPolicy, Envelope } from './crypto.js';
import type { Inspector, Verdict } from './inspector.js';

interface Task extends Envelope { attemptId: string }

export class InspectionWorker {
  constructor(private readonly db: Pool, private readonly policy: DocumentPolicy, private readonly inspector: Inspector) {}

  private claim(fileId?: string) {
    return transaction(this.db, async db => {
      const { rows: [file] } = await db.query<Envelope & { dueAt: Date }>(
        `SELECT f.id, f.client_id AS "clientId", f.request_id AS "requestId", f.revision, f.media_type AS "mediaType",
           f.digest, f.key_id AS "keyId", f.wrapped_key AS "wrappedKey", f.ciphertext, p.due_at AS "dueAt"
         FROM documents.pending p JOIN documents.files f ON p.file_id=f.id
         WHERE p.due_at <= statement_timestamp() AND ($1::uuid IS NULL OR p.file_id=$1)
         ORDER BY p.due_at,p.file_id
         LIMIT 1 FOR UPDATE OF p SKIP LOCKED`, [fileId],
      );
      if (!file) return null;
      await db.query(
        `UPDATE documents.inspections SET result='expired',finished_at=clock_timestamp()
         WHERE file_id=$1 AND finished_at IS NULL`, [file.id],
      );
      const { rows: [lease] } = await db.query(
        `INSERT INTO documents.inspections(file_id,client_id,due_at) VALUES ($1,$2,$3)
         RETURNING id,lease_until`, [file.id,file.clientId,file.dueAt],
      );
      await db.query('UPDATE documents.pending SET due_at=$2 WHERE file_id=$1',[file.id,lease.lease_until]);
      return { ...file,attemptId: lease.id } as Task;
    });
  }

  private finish(task: Task, verdict?: Verdict) {
    return transaction(this.db, async db => {
      await db.query('SELECT 1 FROM documents.pending WHERE file_id=$1 FOR UPDATE',[task.id]);
      const updated = await db.query(
        `UPDATE documents.inspections SET result=$2,finished_at=clock_timestamp()
         WHERE id=$1 AND finished_at IS NULL AND lease_until > clock_timestamp()`,
        [task.attemptId,verdict?.outcome ?? 'unavailable'],
      );
      if (!updated.rowCount) return 'expired';
      if (!verdict) {
        await db.query("UPDATE documents.pending SET due_at=clock_timestamp()+interval '5 minutes' WHERE file_id=$1",[task.id]);
        return 'unavailable';
      }
      await db.query(
        'INSERT INTO documents.verdicts(file_id,client_id,outcome,engine) VALUES ($1,$2,$3,$4)',
        [task.id,task.clientId,verdict.outcome,verdict.engine],
      );
      await db.query('DELETE FROM documents.pending WHERE file_id=$1',[task.id]);
      return verdict.outcome;
    });
  }

  async next(fileId?: string) {
    const task = await this.claim(fileId);
    if (!task) return null;
    let verdict: Verdict | undefined;
    let content: Buffer | undefined;
    try {
      content = decryptFile(task,this.policy);
      verdict = await this.inspector.inspect({
        attemptId: task.attemptId, mediaType: task.mediaType, digest: task.digest, content,
      });
    } catch {
      // Never turn a timeout, decryption failure or invalid reply into a clearance.
    } finally {
      content?.fill(0);
    }
    const result = await this.finish(task,verdict);
    return { attemptId: task.attemptId,result };
  }
}
