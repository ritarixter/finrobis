import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../infrastructure.js';

export type OperationKind = 'fiat_deposit' | 'fiat_withdrawal' | 'crypto_deposit' | 'crypto_withdrawal' | 'conversion';

interface OperationReference {
  id: string;
  kind: OperationKind;
  recordedAt: Date;
}

const fields = 'id, kind, recorded_at AS "recordedAt"';

@Injectable()
export class OperationsService {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  async register(
    operation: { id: string; clientId: string; kind: OperationKind },
    db: Pool | PoolClient = this.postgres,
  ): Promise<OperationReference> {
    const result = await db.query<OperationReference>(
      `INSERT INTO operations.customer_operations (id, client_id, kind) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO NOTHING RETURNING ${fields}`,
      [operation.id, operation.clientId, operation.kind],
    );
    if (result.rows[0]) return result.rows[0];

    const existing = await this.findForClient(operation.clientId, operation.id, db);
    if (!existing || existing.kind !== operation.kind) {
      throw new ConflictException('Operation reference is already in use');
    }
    return existing;
  }

  async findForClient(clientId: string, operationId: string, db: Pool | PoolClient = this.postgres): Promise<OperationReference | null> {
    const { rows: [operation] } = await db.query<OperationReference>(
      `SELECT ${fields} FROM operations.customer_operations WHERE id = $1 AND client_id = $2`,
      [operationId, clientId],
    );
    return operation ?? null;
  }
}
