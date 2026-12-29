import { BadRequestException, Controller, ForbiddenException, Get, Header, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import { AuthModule } from '../auth/auth.module.js';
import { SessionAudience, SessionGuard } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, lockSession, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { InfrastructureModule, POSTGRES_POOL } from '../infrastructure.js';
import { ApiPeriod, period } from '../http/period.js';
import type { Period } from '../http/period.js';

const visible = `
  SELECT i.id,i.template,i.template_version AS "templateVersion",
    COALESCE(i.security_event_id,i.document_request_id) AS reference,
    CASE WHEN i.document_request_id IS NULL THEN 'completed' ELSE 'action_required' END AS meaning,
    CASE WHEN i.document_request_id IS NULL THEN 'security-events' ELSE 'document-requests' END AS target,
    r.client_id AS "clientId",i.created_at AS "createdAt",i.read_at AS "readAt"
  FROM notifications.inbox i
  LEFT JOIN documents.requests r ON r.id=i.document_request_id
  LEFT JOIN client_identity.memberships m ON m.id=r.membership_id AND m.user_id=i.user_id AND m.ended_at IS NULL
  WHERE i.user_id=$1 AND (i.document_request_id IS NULL OR m.id IS NOT NULL)`;
const targets = ['document-requests','security-events'] as const;
type Target = (typeof targets)[number];
const notification = objectSchema({
  id: uuid, template: { type: 'string', enum: ['credentials_set','credentials_disabled','session_revoked','document_requested'] },
  templateVersion: { type: 'integer', minimum: 1 }, reference: { ...uuid, description: 'Номер события безопасности или запроса документа' },
  meaning: { type: 'string', enum: ['completed','action_required'] }, target: { type: 'string', enum: ['security-events','document-requests'] },
  clientId: { ...uuid,nullable: true }, createdAt: timestamp, readAt: { ...timestamp, nullable: true },
});

@Injectable()
export class InboxService {
  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool) {}

  // Visibility first, then state and period, then the page. The cursor is looked up among all
  // visible notices, so it keeps working after the last notice of a page has been read.
  async list(actor: Actor, state?: string, after?: string, dates: Period = { start: null, end: null }, target?: string) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    if (state !== undefined && state !== 'unread' && state !== 'read') throw new BadRequestException();
    if (target !== undefined && !targets.includes(target as Target)) throw new BadRequestException('Invalid target');
    const { rows } = await this.db.query(
      `WITH scoped AS NOT MATERIALIZED (${visible})
       SELECT * FROM scoped
       WHERE ($2::text IS NULL OR ("readAt" IS NULL) = ($2='unread'))
         AND ($4::timestamptz IS NULL OR "createdAt" >= $4) AND ($5::timestamptz IS NULL OR "createdAt" < $5)
         AND ($6::text IS NULL OR target = $6)
         AND ($3::uuid IS NULL OR ("createdAt",id) < (
           SELECT "createdAt",id FROM scoped WHERE id=$3
         ))
       ORDER BY "createdAt" DESC,id DESC LIMIT 51`, [actor.userId, state, after, dates.start, dates.end, target],
    );
    return { notifications: rows.slice(0,50), nextCursor: rows.length > 50 ? rows[49].id : null };
  }

  // One notice in the list's shape and under the list's visibility: a document notice needs the
  // active membership its request was made for. Opening it leaves readAt as it was.
  async get(actor: Actor, id: string) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    const { rows: [notice] } = await this.db.query(`${visible} AND i.id=$2`, [actor.userId, id]);
    if (!notice) throw new NotFoundException();
    return notice;
  }

  // Same visibility as the list, across all pages. Reading the count changes nothing.
  async unreadCount(actor: Actor) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    const { rows: [row] } = await this.db.query<{ unreadCount: number }>(
      `WITH scoped AS NOT MATERIALIZED (${visible})
       SELECT count(*)::int AS "unreadCount" FROM scoped WHERE "readAt" IS NULL`, [actor.userId],
    );
    return { unreadCount: row!.unreadCount };
  }

  markRead(actor: Actor, id: string) {
    if (actor.audience !== 'customer') throw new ForbiddenException();
    return transaction(this.db, async db => {
      await lockSession(db, actor);
      const { rows: [notice] } = await db.query(
        `${visible} AND i.id=$2 FOR UPDATE OF i`, [actor.userId,id],
      );
      if (!notice) throw new NotFoundException();
      if (notice.clientId) {
        const link = await db.query(
          `SELECT 1 FROM client_identity.memberships m JOIN documents.requests r ON r.membership_id=m.id
           WHERE r.id=$1 AND m.user_id=$2 AND m.ended_at IS NULL FOR SHARE OF m`,
          [notice.reference,actor.userId],
        );
        if (!link.rowCount) throw new NotFoundException();
      }
      if (notice.readAt === null) {
        const { rows: [change] } = await db.query(
          'UPDATE notifications.inbox SET read_at=clock_timestamp(),read_request_id=$2 WHERE id=$1 RETURNING read_at',
          [id,actor.requestId],
        );
        notice.readAt = change.read_at;
      }
      return notice;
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
  @QueryFields('state','target','after','from','to')
  @ApiQuery(afterQuery)
  @ApiQuery({ name: 'state', enum: ['read','unread'], required: false })
  @ApiQuery({ name: 'target', enum: targets, required: false, description: 'Только уведомления о запросах документов или только о событиях безопасности' })
  @ApiPeriod()
  @ApiOperation({ summary: 'Мои уведомления от новых к старым',
    description: 'Для document_requested откройте список документов клиента по clientId. Поле reference указывает на номер запроса. Для остальных событий откройте историю безопасности. Период from–to относится к времени создания уведомления. Для продолжения передавайте те же state, target, from и to. Получение списка не отмечает его как прочитанный. Счётчик unread-count не учитывает ни период, ни target.' })
  @ApiOkResponse({ schema: pageSchema('notifications', notification) })
  list(@Req() req: SessionRequest, @Query('state') state?: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('target') target?: string) {
    return this.inbox.list(commandActor(req), state, after, period(from, to), target);
  }

  @Get('unread-count')
  @QueryFields()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Число моих непрочитанных уведомлений',
    description: 'Считаются все непрочитанные уведомления на всех страницах списка по тем же правилам видимости. Пользователь определяется по сессии. Запрос ничего не отмечает прочитанным.' })
  @ApiOkResponse({ schema: objectSchema({ unreadCount: { type: 'integer', minimum: 0 } }), example: { unreadCount: 52 } })
  unreadCount(@Req() req: SessionRequest) {
    return this.inbox.unreadCount(commandActor(req));
  }

  // Declared after unread-count so that the static route is matched first.
  @Get(':notificationId')
  @QueryFields()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Одно моё уведомление',
    description: 'Ответ совпадает с элементом списка. Видимость та же: уведомление о запросе документа доступно только при действующей связи с клиентом, для которой создан запрос. Открытие карточки не отмечает уведомление прочитанным. Чужое или скрытое уведомление даёт 404.' })
  @ApiOkResponse({ schema: notification })
  get(@Req() req: SessionRequest, @Param('notificationId', ParseUUIDPipe) id: string) {
    return this.inbox.get(commandActor(req), id.toLowerCase());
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
