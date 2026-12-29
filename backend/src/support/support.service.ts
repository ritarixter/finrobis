import type { Period } from '../http/period.js';
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { transaction, lockSession } from '../commands.js';
import type { Actor } from '../commands.js';
import type { Session } from '../auth/auth.service.js';
import { digestToken } from '../auth/crypto.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { OperationsService } from '../operations/operations.service.js';

export const categories = ['account', 'payments', 'trading', 'other'] as const;
export const queues = ['support', 'operations', 'compliance', 'finance'] as const;
export const statuses = ['open', 'awaiting_customer', 'awaiting_staff', 'escalated', 'resolved', 'closed'] as const;

export type Category = (typeof categories)[number];
type Queue = (typeof queues)[number];
type Status = (typeof statuses)[number];

export type SupportCommand =
  | { kind: 'created'; category: Category; subject: string; body: string; operationId?: string }
  | { kind: 'operation_linked'; ticketId: string; operationId: string; body: string }
  | { kind: 'reply' | 'note'; ticketId: string; body: string }
  | { kind: 'status'; ticketId: string; body: string; status: Status; version: number }
  | { kind: 'escalated'; ticketId: string; body: string; queue: Queue; version: number };

interface Ticket {
  id: string;
  clientId: string;
  category: Category;
  subject: string;
  status: Status;
  queue: Queue;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  customerUpdatedAt: Date;
  operationId: string | null;
}

interface Scope {
  customer: boolean;
  queues: Queue[];
  canViewOperation: boolean;
}

interface Receipt {
  ticketId: string;
  activityId: string;
}

const ticketFields = `id, client_id AS "clientId", category, subject, status, queue, version,
  created_at AS "createdAt", updated_at AS "updatedAt", customer_updated_at AS "customerUpdatedAt", operation_id AS "operationId"`;

const transitions: Record<Status, readonly Status[]> = {
  open: ['awaiting_customer', 'awaiting_staff', 'resolved'],
  awaiting_customer: ['awaiting_staff', 'resolved'],
  awaiting_staff: ['awaiting_customer', 'resolved'],
  escalated: ['awaiting_customer', 'awaiting_staff', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};

interface Activity {
  id: string;
  audience: 'customer' | 'staff';
  actorId: string;
  kind: string;
  body: string;
  detail: unknown;
  createdAt: Date;
  noteQueue: Queue | null;
}

// Cabinet responses are built only from these allow-lists. A column added to a
// query never reaches the customer until someone adds it here on purpose.
export const customerTicketFields = ['id', 'clientId', 'category', 'subject', 'status', 'createdAt', 'updatedAt'] as const;
export const staffTicketFields = [...customerTicketFields, 'queue', 'version'] as const;
export const customerActivityFields = ['id', 'audience', 'kind', 'body', 'createdAt'] as const;
export const staffActivityFields = [...customerActivityFields, 'actorId', 'detail', 'noteQueue'] as const;
export const operationReferenceFields = ['id', 'kind', 'recordedAt'] as const;

type CustomerTicket = Pick<Ticket, (typeof customerTicketFields)[number]>;
type StaffTicket = Pick<Ticket, (typeof staffTicketFields)[number]>;
type CustomerActivity = Pick<Activity, (typeof customerActivityFields)[number]>;
type StaffActivity = Pick<Activity, (typeof staffActivityFields)[number]>;

function pick<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) result[key] = source[key];
  return result;
}

// The customer sees the time of the last public change, never internal activity.
export function customerTicket(ticket: Ticket): CustomerTicket {
  return pick({ ...ticket, updatedAt: ticket.customerUpdatedAt }, customerTicketFields);
}

export function staffTicket(ticket: Ticket): StaffTicket {
  return pick(ticket, staffTicketFields);
}

export function customerActivity(entry: Activity): CustomerActivity {
  return pick(entry, customerActivityFields);
}

export function staffActivity(entry: Activity): StaffActivity {
  return pick(entry, staffActivityFields);
}

function visibleTicket(ticket: Ticket, customer: boolean): CustomerTicket | StaffTicket {
  return customer ? customerTicket(ticket) : staffTicket(ticket);
}

// Timeline entries the caller may see, shared by the ticket view and the single-entry read.
// $1 ticket, $2 customer, $3 staff queues, $4 operation.reference.read.
const visibleActivity = (ticket: string, customer: string, queues: string, canViewOperation: string) => `
  SELECT id, audience, actor_id AS "actorId", kind, body, detail, note_queue AS "noteQueue", created_at AS "createdAt"
  FROM support.activity WHERE ticket_id = ${ticket} AND (
    (${customer} AND kind IN ('created', 'reply')) OR
    (NOT ${customer} AND (note_queue IS NULL OR note_queue = ANY(${queues}::text[]))
      AND (kind <> 'operation_linked' OR ${canViewOperation}))
  )`;

@Injectable()
export class SupportService {
  constructor(
    @Inject(POSTGRES_POOL) private readonly postgres: Pool,
    @Inject(OperationsService) private readonly operations: OperationsService,
  ) {}

  private async scope(db: Pool | PoolClient, session: Pick<Session, 'userId' | 'audience'>, clientId: string, lock = false): Promise<Scope> {
    if (session.audience === 'customer') {
      const link = await db.query(
        `SELECT id FROM client_identity.memberships
         WHERE client_id = $1 AND user_id = $2 AND ended_at IS NULL${lock ? ' FOR SHARE' : ''}`,
        [clientId, session.userId],
      );
      if (!link.rowCount) throw new ForbiddenException();
      return { customer: true, queues: [], canViewOperation: true };
    }

    const result = await db.query<{ permission: string }>(
      `SELECT p.permission FROM auth.staff_profile_grants AS g
       JOIN auth.staff_profile_permissions AS p ON p.profile_code = g.profile_code
       WHERE g.client_id = $1 AND g.user_id = $2 AND g.revoked_at IS NULL
         AND (p.permission LIKE 'support.queue.%' OR p.permission = 'operation.reference.read')${lock ? ' FOR SHARE OF g' : ''}`,
      [clientId, session.userId],
    );
    const assigned = queues.filter((queue) => result.rows.some((row) => row.permission === `support.queue.${queue}`));
    if (!assigned.length) throw new ForbiddenException();
    return {
      customer: false, queues: assigned,
      canViewOperation: result.rows.some(({ permission }) => permission === 'operation.reference.read'),
    };
  }

  private async ticket(db: Pool | PoolClient, clientId: string, ticketId: string, scope: Scope, lock = false): Promise<Ticket> {
    const { rows: [ticket] } = await db.query<Ticket>(
      `SELECT ${ticketFields} FROM support.tickets
       WHERE client_id = $1 AND id = $2 AND ($3 OR queue = ANY($4::text[]))${lock ? ' FOR UPDATE' : ' FOR SHARE'}`,
      [clientId, ticketId, scope.customer || scope.queues.includes('support'), scope.queues],
    );
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  // operationId narrows the list to tickets already linked to that operation. The operation itself is
  // never looked up, so an unknown operation and another client's operation both give an empty page.
  async list(
    session: Actor, clientId: string, dates: Period, order: 'oldest' | 'newest',
    status?: Status, queue?: Queue, after?: string, operationId?: string, category?: Category,
  ) {
    return transaction(this.postgres, async db => {
      await lockSession(db, session);
      const scope = await this.scope(db, session, clientId, true);
      if (scope.customer && queue) throw new ForbiddenException();
      if (operationId && !scope.canViewOperation) throw new ForbiddenException();
      const { rows } = await db.query<Ticket>(
        `SELECT ${ticketFields} FROM support.tickets
         WHERE client_id = $1 AND ($2 OR queue = ANY($3::text[]))
           AND ($4::text IS NULL OR status = $4)
           AND ($5::text IS NULL OR queue = $5)
           AND ($7::timestamptz IS NULL OR created_at >= $7) AND ($8::timestamptz IS NULL OR created_at < $8)
           AND ($9::uuid IS NULL OR operation_id = $9)
           AND ($10::text IS NULL OR category = $10)
           AND ($6::uuid IS NULL OR (created_at, id) ${order === 'newest' ? '<' : '>'} (
             SELECT created_at, id FROM support.tickets WHERE client_id = $1 AND id = $6
               AND ($2 OR queue = ANY($3::text[]))
           ))
         ORDER BY ${order === 'newest' ? 'created_at DESC, id DESC' : 'created_at, id'} LIMIT 51`,
        [clientId, scope.customer || scope.queues.includes('support'), scope.queues, status, queue, after,
          dates.start, dates.end, operationId, category],
      );
      return {
        tickets: rows.slice(0, 50).map((row) => visibleTicket(row, scope.customer)),
        nextCursor: rows.length > 50 ? rows[49]!.id : null,
      };
    });
  }

  async listQueue(
    session: Session, queue: Queue, dates: Period, order: 'oldest' | 'newest', status?: Status, after?: string, category?: Category,
  ) {
    if (session.audience !== 'staff') throw new ForbiddenException();
    const sort = order === 'newest' ? '"createdAt" DESC, id DESC' : '"createdAt", id';
    const { rows: [page] } = await this.postgres.query<{ allowed: boolean; tickets: Ticket[] }>(
      `WITH permitted AS MATERIALIZED (
         SELECT DISTINCT g.client_id FROM auth.staff_profile_grants AS g
         JOIN auth.staff_profile_permissions AS p ON p.profile_code = g.profile_code
         WHERE g.user_id = $1 AND g.revoked_at IS NULL AND p.permission = $2
       ), scoped AS NOT MATERIALIZED (
         SELECT ${ticketFields} FROM support.tickets
         WHERE queue = $3 AND client_id IN (SELECT client_id FROM permitted)
       ), selected AS (
         SELECT * FROM scoped
         WHERE ($4::text IS NULL OR status = $4)
           AND ($8::text IS NULL OR category = $8)
           AND ($6::timestamptz IS NULL OR "createdAt" >= $6) AND ($7::timestamptz IS NULL OR "createdAt" < $7)
           AND ($5::uuid IS NULL OR ("createdAt", id) ${order === 'newest' ? '<' : '>'} (SELECT "createdAt", id FROM scoped WHERE id = $5))
         ORDER BY ${sort} LIMIT 51
       )
       SELECT EXISTS (SELECT 1 FROM permitted) AS allowed,
         COALESCE((SELECT json_agg(selected ORDER BY ${sort}) FROM selected), '[]') AS tickets`,
      [session.userId, `support.queue.${queue}`, queue, status, after, dates.start, dates.end, category],
    );
    if (!page?.allowed) throw new ForbiddenException();
    return {
      tickets: page.tickets.slice(0, 50).map(staffTicket),
      nextCursor: page.tickets.length > 50 ? page.tickets[49]!.id : null,
    };
  }

  // Same access area as listQueue: the queue's tickets of clients where the user holds a live
  // support.queue.{queue} grant. DISTINCT keeps repeated grants from doubling the counts.
  async queueSummary(session: Session, queue: Queue, dates: Period) {
    if (session.audience !== 'staff') throw new ForbiddenException();
    const { rows: [summary] } = await this.postgres.query<{ allowed: boolean; counts: Record<string, number> }>(
      `WITH permitted AS MATERIALIZED (
         SELECT DISTINCT g.client_id FROM auth.staff_profile_grants AS g
         JOIN auth.staff_profile_permissions AS p ON p.profile_code = g.profile_code
         WHERE g.user_id = $1 AND g.revoked_at IS NULL AND p.permission = $2
       ), counted AS (
         SELECT status, count(*)::int AS n FROM support.tickets
         WHERE queue = $3 AND client_id IN (SELECT client_id FROM permitted)
           AND ($4::timestamptz IS NULL OR created_at >= $4) AND ($5::timestamptz IS NULL OR created_at < $5)
         GROUP BY status
       )
       SELECT EXISTS (SELECT 1 FROM permitted) AS allowed,
         COALESCE((SELECT json_object_agg(status, n) FROM counted), '{}') AS counts`,
      [session.userId, `support.queue.${queue}`, queue, dates.start, dates.end],
    );
    if (!summary?.allowed) throw new ForbiddenException();
    const byStatus = Object.fromEntries(statuses.map((status) => [status, summary.counts[status] ?? 0])) as Record<Status, number>;
    return { total: Object.values(byStatus).reduce((sum, n) => sum + n, 0), byStatus };
  }

  async view(session: Actor, clientId: string, ticketId: string, after?: string) {
    return transaction(this.postgres, async db => {
      await lockSession(db, session);
      const scope = await this.scope(db, session, clientId, true);
      const ticket = await this.ticket(db, clientId, ticketId, scope);
      const operation = scope.canViewOperation && ticket.operationId
        ? await this.operations.findForClient(clientId, ticket.operationId, db)
        : null;
      const { rows } = await db.query<Activity>(
        `WITH visible AS NOT MATERIALIZED (${visibleActivity('$1', '$2', '$3', '$5')})
         SELECT * FROM visible WHERE ($4::uuid IS NULL OR ("createdAt", id) > (
           SELECT "createdAt", id FROM visible WHERE id = $4
         )) ORDER BY "createdAt", id LIMIT 51`,
        [ticketId, scope.customer, scope.queues, after, scope.canViewOperation],
      );
      const page = rows.slice(0, 50);
      return {
        ticket: {
          ...visibleTicket(ticket, scope.customer),
          ...(operation ? { operation: pick(operation, operationReferenceFields) } : {}),
        },
        activity: page.map(scope.customer ? customerActivity : staffActivity),
        nextCursor: rows.length > 50 ? page[49]!.id : null,
      };
    });
  }

  // One timeline entry under the view's rules: the client, the ticket and its queue are checked
  // first, then the entry must be visible in that ticket. A hidden entry and an entry of another
  // ticket give the same 404.
  async activity(session: Actor, clientId: string, ticketId: string, activityId: string) {
    return transaction(this.postgres, async db => {
      await lockSession(db, session);
      const scope = await this.scope(db, session, clientId, true);
      await this.ticket(db, clientId, ticketId, scope);
      const { rows: [entry] } = await db.query<Activity>(
        `${visibleActivity('$1', '$2', '$3', '$4')} AND id = $5`,
        [ticketId, scope.customer, scope.queues, scope.canViewOperation, activityId],
      );
      if (!entry) throw new NotFoundException('Activity not found');
      return scope.customer ? customerActivity(entry) : staffActivity(entry);
    });
  }

  async receipt(session: Actor,clientId: string,ref: { keyHash: string | null; requestId: string | null }) {
    return transaction(this.postgres, async db => {
      await lockSession(db,session);
      const scope = await this.scope(db,session,clientId,true);
      const { rows: [row] } = await db.query(
        `SELECT id AS "activityId",ticket_id AS "ticketId",request_id AS "requestId",created_at AS "recordedAt"
         FROM support.activity WHERE client_id=$1 AND actor_id=$2 AND audience=$3
           AND (request_key_hash=$4 OR request_id=$5)
           AND (note_queue IS NULL OR note_queue=ANY($6::text[]))
           AND (kind<>'operation_linked' OR $7)`,
        [clientId,session.userId,session.audience,ref.keyHash,ref.requestId,scope.queues,scope.canViewOperation],
      );
      if (!row) throw new NotFoundException();
      await this.ticket(db,clientId,row.ticketId,scope);
      return { result: 'recorded',...row };
    });
  }

  async mutate(session: Actor, clientId: string, key: string, command: SupportCommand): Promise<Receipt> {
    return transaction(this.postgres, async (db) => {
      await lockSession(db, session);
      const scope = await this.scope(db, session, clientId, true);
      const ticket = command.kind === 'created' ? null : await this.ticket(db, clientId, command.ticketId, scope, true);
      if (!scope.customer && !scope.queues.includes('support') && !ticket) throw new ForbiddenException();
      if (scope.customer && !['created', 'reply', 'operation_linked'].includes(command.kind)) throw new ForbiddenException();
      if (command.kind === 'escalated' && !scope.queues.includes('support')) throw new ForbiddenException();
      if ('operationId' in command && command.operationId && !scope.canViewOperation) throw new ForbiddenException();

      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        JSON.stringify([clientId, session.userId, session.audience, key]),
      ]);
      const keyHash = digestToken(key);
      const fingerprint = digestToken(JSON.stringify(command));
      const { rows: [existing] } = await db.query<Receipt & { fingerprint: string }>(
        `SELECT id AS "activityId", ticket_id AS "ticketId", fingerprint FROM support.activity
         WHERE client_id = $1 AND actor_id = $2 AND audience = $3 AND request_key_hash = $4`,
        [clientId, session.userId, session.audience, keyHash],
      );
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new ConflictException('Idempotency key already used');
        return { ticketId: existing.ticketId, activityId: existing.activityId };
      }

      return this.apply(db, session, clientId, keyHash, fingerprint, command, ticket, scope);
    });
  }

  private async apply(
    db: PoolClient, session: Actor, clientId: string, keyHash: string,
    fingerprint: string, command: SupportCommand, ticket: Ticket | null, scope: Scope,
  ): Promise<Receipt> {
    let ticketId: string;
    let noteQueue: Queue | null = null;
    let detail: object | null = null;
    const operationId = 'operationId' in command ? command.operationId : undefined;
    if (operationId && !await this.operations.findForClient(clientId, operationId, db)) {
      throw new NotFoundException('Operation not found');
    }
    if (command.kind === 'created') {
      const result = await db.query<{ id: string }>(
        'INSERT INTO support.tickets (client_id, category, subject, operation_id) VALUES ($1, $2, $3, $4) RETURNING id',
        [clientId, command.category, command.subject, operationId],
      );
      ticketId = result.rows[0]!.id;
    } else {
      if (!ticket) throw new NotFoundException('Ticket not found');
      ticketId = ticket.id;
      if (ticket.status === 'closed' || (ticket.status === 'resolved' && command.kind !== 'status')) {
        throw new ConflictException('Ticket must be open');
      }

      let newStatus: Status = ticket.status;
      let newQueue = ticket.queue;
      if (command.kind === 'status' || command.kind === 'escalated') {
        if (ticket.version !== command.version) throw new ConflictException('Ticket version is stale');
        if (command.kind === 'status') {
          if (!transitions[ticket.status].includes(command.status)) throw new ConflictException('Invalid status transition');
          newStatus = command.status;
          detail = { previousStatus: ticket.status, status: newStatus };
        } else {
          if (ticket.queue === command.queue) throw new ConflictException('Ticket is already in that queue');
          newQueue = command.queue;
          newStatus = 'escalated';
          detail = { previousQueue: ticket.queue, queue: newQueue, previousStatus: ticket.status, status: newStatus };
        }
      }
      if (command.kind === 'reply' && scope.customer && ticket.status === 'awaiting_customer') {
        newStatus = 'awaiting_staff';
        detail = { previousStatus: ticket.status, status: newStatus };
      }
      if (command.kind === 'note') noteQueue = scope.queues.includes(ticket.queue) ? ticket.queue : 'support';
      if (command.kind === 'operation_linked') {
        if (ticket.operationId) throw new ConflictException('Ticket is already linked to an operation');
        detail = { operationId: command.operationId };
      }

      await db.query(
        `UPDATE support.tickets SET status = $2, queue = $3, updated_at = statement_timestamp(),
           customer_updated_at = CASE WHEN $4 THEN statement_timestamp() ELSE customer_updated_at END,
           operation_id = COALESCE($5::uuid, operation_id),
           version = version + CASE WHEN status <> $2 OR queue <> $3 OR $5::uuid IS NOT NULL THEN 1 ELSE 0 END
         WHERE id = $1`,
        [ticketId, newStatus, newQueue,
          command.kind === 'reply' || command.kind === 'operation_linked' || newStatus !== ticket.status, operationId],
      );
    }
    const result = await db.query<{ id: string }>(
      `INSERT INTO support.activity
         (ticket_id, client_id, actor_id, audience, kind, body, note_queue, detail, request_key_hash, fingerprint, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [ticketId, clientId, session.userId, session.audience, command.kind, command.body, noteQueue, detail, keyHash, fingerprint, session.requestId],
    );
    return { ticketId, activityId: result.rows[0]!.id };
  }
}
