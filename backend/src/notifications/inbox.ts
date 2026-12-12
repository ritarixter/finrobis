import { BadRequestException, Controller, ForbiddenException, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import { AuthModule } from '../auth/auth.module.js';
import { SessionAudience, SessionGuard } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, lockSession, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { InfrastructureModule, POSTGRES_POOL } from '../infrastructure.js';

const fields = `id, template, template_version AS "templateVersion", security_event_id AS "reference",
  'completed' AS meaning, 'security-events' AS target, created_at AS "createdAt", read_at AS "readAt"`;
const notification = objectSchema({
  id: uuid, template: { type: 'string', enum: ['credentials_set','credentials_disabled','session_revoked'] },
  templateVersion: { type: 'integer', minimum: 1 }, reference: { ...uuid, description: 'Номер события безопасности' },
  meaning: { type: 'string', enum: ['completed'] }, target: { type: 'string', enum: ['security-events'] },
  createdAt: timestamp, readAt: { ...timestamp, nullable: true },
});

@Injectable()
export class InboxService {
  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool) {}

  async list(actor: Actor, state?: string, after?: string) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    if (state !== undefined && state !== 'unread' && state !== 'read') throw new BadRequestException();
    const { rows } = await this.db.query(
      `SELECT ${fields} FROM notifications.inbox WHERE user_id = $1
         AND ($2::text IS NULL OR (read_at IS NULL) = ($2='unread'))
         AND ($3::uuid IS NULL OR (created_at,id) < (
           SELECT created_at,id FROM notifications.inbox WHERE user_id=$1 AND id=$3
         ))
       ORDER BY created_at DESC,id DESC LIMIT 51`, [actor.userId, state, after],
    );
    return { notifications: rows.slice(0,50), nextCursor: rows.length > 50 ? rows[49].id : null };
  }

  markRead(actor: Actor, id: string) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    return transaction(this.db, async db => {
      await lockSession(db, actor);
      const { rows: [notice] } = await db.query(
        `UPDATE notifications.inbox SET read_at=clock_timestamp(), read_request_id=$3
         WHERE user_id=$1 AND id=$2 AND read_at IS NULL RETURNING ${fields}`,
        [actor.userId, id, actor.requestId],
      );
      if (notice) return notice;
      const { rows: [existing] } = await db.query(
        `SELECT ${fields} FROM notifications.inbox WHERE user_id=$1 AND id=$2`, [actor.userId,id],
      );
      if (!existing) throw new NotFoundException();
      return existing;
    });
  }
}

@ApiTags('Notifications')
@ApiBearerAuth()
@SessionAudience('customer')
@UseGuards(SessionGuard)
@Controller('customer/notifications')
export class InboxController {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}

  @Get()
  @QueryFields('state','after')
  @ApiQuery(afterQuery)
  @ApiQuery({ name: 'state', enum: ['read','unread'], required: false })
  @ApiOperation({ summary: 'Мои уведомления безопасности от новых к старым',
    description: 'Только события личной учётной записи. template определяет вид изменения, reference указывает на запись в моей истории безопасности. Получение списка не отмечает его как прочитанный.' })
  @ApiOkResponse({ schema: pageSchema('notifications', notification) })
  list(@Req() req: SessionRequest, @Query('state') state?: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string) {
    return this.inbox.list(commandActor(req), state, after);
  }

  @Post(':notificationId/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Отметить уведомление прочитанным',
    description: 'Сохраняется время первого прочтения. Повтор по тому же идентификатору безопасен. Это действие ничего не подтверждает и не меняет доступ.' })
  @ApiOkResponse({ schema: notification })
  read(@Req() req: SessionRequest, @Param('notificationId', ParseUUIDPipe) id: string) {
    if (req.body !== undefined) throw new BadRequestException();
    return this.inbox.markRead(commandActor(req), id);
  }
}

@Module({
  imports: [AuthModule, InfrastructureModule],
  controllers: [InboxController],
  providers: [InboxService],
})
export class InboxModule {}
