import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { POSTGRES_POOL } from '../infrastructure.js';

export interface User {
  id: string;
  fullName: string;
  email: string;
  createdAt: Date;
}

export type ClientKind = 'individual' | 'business';

export interface Client {
  id: string;
  kind: ClientKind;
  displayName: string;
  lifecycleStatus: string;
  createdAt: Date;
}

export interface Membership {
  id: string;
  clientId: string;
  userId: string;
  startedAt: Date;
  endedAt: Date | null;
}

const membershipFields = `
  id,
  client_id AS "clientId",
  user_id AS "userId",
  started_at AS "startedAt",
  ended_at AS "endedAt"
`;

@Injectable()
export class ClientIdentityService {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  async createUser(fullName: string, email: string): Promise<User> {
    const result = await this.postgres.query<User>(
      `INSERT INTO client_identity.users (full_name, email)
       VALUES ($1, lower($2))
       RETURNING id, full_name AS "fullName", email, created_at AS "createdAt"`,
      [fullName.trim(), email.trim()],
    );
    return result.rows[0]!;
  }

  async createClient(kind: ClientKind, displayName: string): Promise<Client> {
    const result = await this.postgres.query<Client>(
      `INSERT INTO client_identity.clients (kind, display_name)
       VALUES ($1, $2)
       RETURNING id, kind, display_name AS "displayName",
                 lifecycle_status AS "lifecycleStatus", created_at AS "createdAt"`,
      [kind, displayName.trim()],
    );
    return result.rows[0]!;
  }

  async addMembership(clientId: string, userId: string): Promise<Membership | null> {
    const result = await this.postgres.query<Membership>(
      `INSERT INTO client_identity.memberships (client_id, client_kind, user_id)
       SELECT id, kind, $2 FROM client_identity.clients WHERE id = $1
       RETURNING ${membershipFields}`,
      [clientId, userId],
    );
    return result.rows[0] ?? null;
  }

  async findActiveMembership(clientId: string, userId: string): Promise<Membership | null> {
    const result = await this.postgres.query<Membership>(
      `SELECT ${membershipFields}
       FROM client_identity.memberships
       WHERE client_id = $1 AND user_id = $2 AND ended_at IS NULL`,
      [clientId, userId],
    );
    return result.rows[0] ?? null;
  }

  async endMembership(clientId: string, membershipId: string): Promise<Membership | null> {
    const result = await this.postgres.query<Membership>(
      `UPDATE client_identity.memberships
       SET ended_at = statement_timestamp()
       WHERE client_id = $1 AND id = $2 AND ended_at IS NULL
       RETURNING ${membershipFields}`,
      [clientId, membershipId],
    );
    return result.rows[0] ?? null;
  }
}
