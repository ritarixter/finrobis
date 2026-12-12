import { BadRequestException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import { commandActor, lockSession, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { SessionGuard } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';

const sessionFields = objectSchema({
  id: uuid, current: { type: 'boolean' }, createdAt: timestamp, lastSeenAt: timestamp,
  expiresAt: timestamp, idleExpiresAt: timestamp,
});
const events = ['login_failed', 'login_succeeded', 'logout', 'session_revoked', 'credentials_set', 'credentials_disabled'];
const eventFields = objectSchema({
  id: uuid, event: { type: 'string', enum: events }, recordedAt: timestamp,
  sessionId: { ...uuid, nullable: true }, requestId: { ...uuid, nullable: true },
});
const optionalId = new ParseUUIDPipe({ optional: true });

@Injectable()
export class SessionService {
  constructor(@Inject(POSTGRES_POOL) private readonly postgres: Pool) {}

  async list(actor: Actor, after?: string) {
    const { rows } = await this.postgres.query(
      `SELECT s.id, s.token_hash = $3 AS current, s.created_at AS "createdAt", s.last_seen_at AS "lastSeenAt",
              s.expires_at AS "expiresAt", LEAST(s.expires_at, s.last_seen_at + interval '15 minutes') AS "idleExpiresAt"
       FROM auth.sessions s JOIN auth.credentials c USING (user_id, audience)
       WHERE s.user_id = $1 AND s.audience = $2 AND c.version = s.credential_version AND c.disabled_at IS NULL
         AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
         AND s.last_seen_at > statement_timestamp() - interval '15 minutes'
         AND ($4::uuid IS NULL OR (s.created_at, s.id) < (
           SELECT created_at, id FROM auth.sessions WHERE user_id = $1 AND audience = $2 AND id = $4
         ))
       ORDER BY s.created_at DESC, s.id DESC LIMIT 51`,
      [actor.userId, actor.audience, actor.sessionHash, after],
    );
    return { sessions: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null };
  }

  async history(actor: Actor, after?: string) {
    const { rows } = await this.postgres.query(
      `SELECT id, event, recorded_at AS "recordedAt", session_id AS "sessionId", request_id AS "requestId"
       FROM auth.security_events WHERE user_id = $1 AND audience = $2
         AND ($3::uuid IS NULL OR (recorded_at, id) < (
           SELECT recorded_at, id FROM auth.security_events WHERE user_id = $1 AND audience = $2 AND id = $3
         ))
       ORDER BY recorded_at DESC, id DESC LIMIT 51`, [actor.userId, actor.audience, after],
    );
    return { events: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null };
  }

  async revoke(actor: Actor, sessionId: string): Promise<void> {
    await transaction(this.postgres, async (db) => {
      // Serialize two sessions attempting to revoke one another.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [actor.userId + actor.audience]);
      await lockSession(db, actor);
      const { rows: [target] } = await db.query(
        `SELECT token_hash = $4 AS current, revoked_at IS NOT NULL AS revoked FROM auth.sessions
         WHERE id = $1 AND user_id = $2 AND audience = $3 FOR UPDATE`,
        [sessionId, actor.userId, actor.audience, actor.sessionHash],
      );
      if (!target) throw new NotFoundException();
      if (target.current) throw new BadRequestException();
      if (target.revoked) return;
      await db.query('UPDATE auth.sessions SET revoked_at = statement_timestamp() WHERE id = $1', [sessionId]);
      await db.query(
        `INSERT INTO auth.security_events(user_id, audience, event, session_id, request_id)
         VALUES ($1, $2, 'session_revoked', $3, $4)`,
        [actor.userId, actor.audience, sessionId, actor.requestId],
      );
    });
  }
}

@ApiTags('Sessions')
@ApiBearerAuth()
@ApiParam({ name: 'audience', enum: ['customer', 'staff'] })
@UseGuards(SessionGuard)
@Controller('auth/:audience')
export class SessionController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  @Get('sessions')
  @ApiOperation({ summary: 'Мои действующие сессии от новых к старым', description: 'current отмечает текущий вход. idleExpiresAt учитывает срок бездействия. В списке нет токенов.' })
  @ApiOkResponse({ schema: pageSchema('sessions', sessionFields) })
  @ApiQuery(afterQuery)
  @QueryFields('after')
  list(@Req() req: SessionRequest, @Query('after', optionalId) after?: string) {
    return this.sessions.list(commandActor(req), after);
  }

  @Post('sessions/:sessionId/revoke')
  @HttpCode(204)
  @ApiOperation({ summary: 'Завершить другую свою сессию', description: 'Повтор по тому же sessionId безопасен. Для текущего входа используйте logout. Чужой или неизвестный идентификатор возвращает 404.' })
  @ApiNoContentResponse({ description: 'Сессия отозвана или уже завершена' })
  revoke(@Req() req: SessionRequest, @Param('sessionId', ParseUUIDPipe) id: string) {
    if (req.body !== undefined) throw new BadRequestException();
    return this.sessions.revoke(commandActor(req), id);
  }

  @Get('security-events')
  @ApiOperation({ summary: 'Моя история входов, выходов и изменений доступа от новых к старым' })
  @ApiOkResponse({ schema: pageSchema('events', eventFields) })
  @ApiQuery(afterQuery)
  @QueryFields('after')
  history(@Req() req: SessionRequest, @Query('after', optionalId) after?: string) {
    return this.sessions.history(commandActor(req), after);
  }
}
