import { Controller, ForbiddenException, Get, Inject, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { AuditRead } from '../http/audit.js';
import { ApiPeriod, period } from '../http/period.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { SessionAudience, SessionGuard } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';

const optionalId = new ParseUUIDPipe({ optional: true });
const event = objectSchema({
  id: uuid, recordedAt: timestamp, requestId: uuid, actorId: uuid,
  audience: { type: 'string', enum: ['customer','staff'] },
  action: { type: 'string', example: 'operation.note.save' }, recordId: { ...uuid, nullable: true },
  version: { type: 'integer', nullable: true }, result: { type: 'string', enum: ['success'] },
});

@ApiTags('Audit')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@SessionAudience('staff')
@Controller('backoffice/clients/:clientId/audit')
export class AuditController {
  constructor(@Inject(POSTGRES_POOL) private readonly db: Pool) {}

  @Get()
  @AuditRead('audit.read')
  @ApiOperation({
    summary: 'Журнал действий по клиенту от новых к старым',
    description: 'Требуется audit.client.read на выбранного клиента. Показывает подтверждённые изменения и чтение сотрудниками. В журнале нет текстов переписки, заметок и секретов. Чтение журнала тоже фиксируется.',
  })
  @ApiOkResponse({ schema: pageSchema('events', event) })
  @ApiPeriod()
  @ApiQuery(afterQuery)
  @ApiQuery({ name: 'requestId', required: false, schema: uuid, description: 'Поиск по номеру запроса' })
  @ApiQuery({ name: 'recordId', required: false, schema: uuid, description: 'Номер операции, обращения, назначения или клиента' })
  @ApiQuery({ name: 'actorId', required: false, schema: uuid, description: 'UUID автора действия. Можно сочетать с другими фильтрами. Для следующей страницы сохраните те же фильтры.' })
  @QueryFields('from', 'to', 'after', 'requestId', 'recordId', 'actorId')
  async list(@Req() request: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('after', optionalId) after?: string,
    @Query('requestId', optionalId) requestId?: string, @Query('recordId', optionalId) recordId?: string,
    @Query('actorId', optionalId) actorId?: string) {
    const { start, end } = period(from, to);
    const { rows: [page] } = await this.db.query(
      `WITH permitted AS MATERIALIZED (
         SELECT 1 FROM auth.staff_profile_grants g
         JOIN auth.staff_profile_permissions p USING (profile_code)
         WHERE g.user_id = $1 AND g.client_id = $2 AND g.revoked_at IS NULL AND p.permission = 'audit.client.read'
       ), filtered AS NOT MATERIALIZED (
         SELECT id, recorded_at AS "recordedAt", request_id AS "requestId", actor_id AS "actorId",
                audience, action, record_id AS "recordId", version, result
         FROM api.audit_events
         WHERE client_id = $2 AND EXISTS (SELECT 1 FROM permitted)
           AND ($3::timestamptz IS NULL OR recorded_at >= $3)
           AND ($4::timestamptz IS NULL OR recorded_at < $4)
           AND ($5::uuid IS NULL OR request_id = $5)
           AND ($6::uuid IS NULL OR record_id = $6)
           AND ($8::uuid IS NULL OR actor_id = $8)
       ), selected AS (
         SELECT * FROM filtered
         WHERE ($7::uuid IS NULL OR ("recordedAt", id) < (
           SELECT "recordedAt", id FROM filtered WHERE id = $7
         ))
         ORDER BY "recordedAt" DESC, id DESC LIMIT 51
       )
       SELECT EXISTS (SELECT 1 FROM permitted) AS allowed,
         COALESCE((SELECT json_agg(selected ORDER BY "recordedAt" DESC, id DESC) FROM selected),'[]') AS events`,
      [request.session.userId, clientId, start, end, requestId, recordId, after, actorId],
    );
    if (!page.allowed) throw new ForbiddenException();
    return { events: page.events.slice(0, 50), nextCursor: page.events.length > 50 ? page.events[49].id : null };
  }
}
