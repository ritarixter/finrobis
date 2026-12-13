import { Inject, Injectable, Logger, ServiceUnavailableException, SetMetadata } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mergeMap } from 'rxjs';
import type { Request } from 'express';
import type { Pool } from 'pg';
import type { Session } from '../auth/auth.service.js';
import { POSTGRES_POOL } from '../infrastructure.js';

const readKey = 'api:audit-read';
export const AuditRead = (action: string) => SetMetadata(readKey, action);
type AuthRequest = Request & { session?: Session };

@Injectable()
export class AccessAudit implements NestInterceptor {
  private readonly logger = new Logger(AccessAudit.name);

  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool, @Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const action = this.reflector.get<string>(readKey, context.getHandler());
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (!action || req.session?.audience !== 'staff') return next.handle();
    // Record a sensitive read before returning the response to the caller.
    return next.handle().pipe(mergeMap(async value => {
      await this.record(req, action, 'success');
      return value;
    }));
  }

  async rejected(req: AuthRequest, status: number) {
    if (!req.session || ![403,404,409,429].includes(status)) return;
    // An unverified target from a denied request must not enter a customer's timeline.
    const route: unknown = req.route?.path;
    const action = typeof route === 'string' && route.startsWith('/api/v1/')
      ? (req.method + ' ' + route).slice(0, 80) : 'api.request';
    await this.record(req, action, status === 409 ? 'conflict' : 'denied').catch(() => undefined);
  }

  private async record(req: AuthRequest, action: string, result: 'success' | 'denied' | 'conflict') {
    const actor = req.session!;
    const requestId = req.res!.locals.requestId as string;
    const { operationId, ticketId, clientId, userId, documentRequestId } = req.params;
    try {
      await this.db.query(
        `INSERT INTO api.audit_events(request_id, actor_id, audience, client_id, action, record_id, result)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [requestId, actor.userId, actor.audience, result === 'success' ? clientId : null,
          action, result === 'success' ? operationId ?? ticketId ?? userId ?? documentRequestId ?? clientId : null, result],
      );
    } catch {
      this.logger.error({ event: 'audit_write_failed', requestId, action, result });
      throw new ServiceUnavailableException();
    }
  }
}
