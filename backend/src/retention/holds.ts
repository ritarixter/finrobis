import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool, PoolClient } from 'pg';
import { AuthModule } from '../auth/auth.module.js';
import { bodyRecord, SessionAudience, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, commandKey, keyHeader, lockSession, once, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { AuditRead } from '../http/audit.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { ApiPeriod, period } from '../http/period.js';
import type { Period } from '../http/period.js';
import { InfrastructureModule, POSTGRES_POOL } from '../infrastructure.js';

const scopes = ['client','support','operations','agreements','ticket','documents','onboarding'];
const decision = { reason: { type: 'string', maxLength: 500 }, reference: { type: 'string', maxLength: 200 } };
const scopeField = { type: 'string', enum: scopes };
const receipt = objectSchema({ holdId: uuid, action: { type: 'string', enum: ['placed','released'] } });
const hold = objectSchema({
  id: uuid, scope: scopeField, ticketId: { ...uuid, nullable: true }, ...decision, placedBy: uuid, placedAt: timestamp,
  releasedBy: { ...uuid, nullable: true }, releasedAt: { ...timestamp, nullable: true },
  releaseReason: { type: 'string', nullable: true }, releaseReference: { type: 'string', nullable: true },
});

type Change = { scope: string; ticketId: string | null } | { holdId: string };

@Injectable()
export class Holds {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private scoped<T>(actor: Actor, client: string, work: (db: PoolClient) => Promise<T>) {
    return transaction(this.pool, async db => {
      await lockSession(db, actor);
      const permission = await db.query(
        `SELECT 1 FROM auth.staff_profile_grants g JOIN auth.staff_profile_permissions p USING (profile_code)
         WHERE g.user_id=$1 AND g.client_id=$2 AND g.revoked_at IS NULL AND p.permission='retention.manage'
         FOR SHARE OF g,p`, [actor.userId,client]);
      if (actor.audience !== 'staff' || !permission.rowCount) throw new ForbiddenException();
      return work(db);
    });
  }

  list(actor: Actor, client: string, dates: Period, state?: string, after?: string) {
    if (state !== undefined && !['active','released'].includes(state)) throw new BadRequestException();
    return this.scoped(actor, client, async db => {
      const { rows } = await db.query(
        `SELECT id,scope,ticket_id AS "ticketId",reason,reference,placed_at AS "placedAt",placed_by AS "placedBy",
            released_at AS "releasedAt", released_by AS "releasedBy", release_reason AS "releaseReason",
            release_reference AS "releaseReference"
         FROM retention.holds WHERE client_id=$1 AND ($2::text IS NULL OR (released_at IS NULL)=($2='active'))
         AND ($3::timestamptz IS NULL OR placed_at >= $3) AND ($4::timestamptz IS NULL OR placed_at < $4)
         AND ($5::uuid IS NULL OR (placed_at,id)<(SELECT placed_at,id FROM retention.holds WHERE client_id=$1 AND id=$5))
         ORDER BY placed_at DESC,id DESC LIMIT 51`, [client,state,dates.start,dates.end,after],
      );
      return { holds: rows.slice(0,50), nextCursor: rows.length>50 ? rows[49].id : null };
    });
  }

  change(actor: Actor, clientId: string, key: string, change: Change, reason: string, reference: string) {
    return this.scoped(actor, clientId, async db => {
      const action = 'holdId' in change ? 'released' : 'placed';
      await db.query('SELECT id FROM client_identity.clients WHERE id=$1 FOR UPDATE', [clientId]);
      const saved = await once(db, actor, key, 'retention.' + action, [clientId,change,reason,reference], async () => {
        const args = [clientId,actor.userId,reason,reference];
        if ('holdId' in change) {
          const ended = await db.query(
            `UPDATE retention.holds SET released_at=clock_timestamp(), released_by=$2, release_reason=$3, release_reference=$4
             WHERE id=$5 AND client_id=$1 AND released_at IS NULL`, [...args,change.holdId],
          );
          if (!ended.rowCount) throw new NotFoundException();
          return { recordId: change.holdId, clientId };
        }
        if (change.ticketId) {
          const ticket = await db.query(
            "SELECT 1 FROM support.tickets WHERE client_id=$1 AND id=$2 AND queue='compliance' FOR SHARE",
            [clientId,change.ticketId],
          );
          if (!ticket.rowCount) throw new NotFoundException();
        }
        const { rows: [created] } = await db.query(
          `INSERT INTO retention.holds(client_id,placed_by,reason,reference,scope,ticket_id)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [...args,change.scope,change.ticketId],
        );
        if (!created) throw new ConflictException();
        return { recordId: created.id, clientId };
      });
      return { holdId: saved.recordId, action };
    });
  }
}

@ApiTags('Retention')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('backoffice/clients/:clientId/retention-holds')
export class HoldsController {
  constructor(@Inject(Holds) private readonly service: Holds) {}

  @Get()
  @AuditRead('retention.read')
  @ApiOperation({ summary: 'Запреты удаления по клиенту, новые сверху. Требуется retention.manage' })
  @ApiQuery(afterQuery)
  @ApiPeriod()
  @ApiQuery({ name: 'state', enum: ['active','released'], required: false })
  @QueryFields('from','to','state','after')
  @ApiOkResponse({ schema: pageSchema('holds', hold) })
  list(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Query('state') state?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string) {
    return this.service.list(commandActor(req), id, period(from,to), state, after);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Запретить удаление записей', description: 'Требуется retention.manage. client охватывает связи, обращения, записи операций, документы, анкеты и соглашения. Для ticket нужен ticketId из очереди Compliance. Укажите основание и номер решения. Запрет не блокирует счёт.' })
  @ApiBody({ schema: objectSchema({ ...decision, scope: scopeField, ticketId: uuid }, ['ticketId']) })
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: receipt })
  async place(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    const body = bodyRecord(input, ['scope','ticketId','reason','reference']);
    const scope = textField(body, 'scope', 20);
    if (!scopes.includes(scope) || (scope === 'ticket') !== ('ticketId' in body)) throw new BadRequestException();
    const ticketId = scope === 'ticket'
      ? (await new ParseUUIDPipe().transform(textField(body,'ticketId',36), { type: 'body' }))!.toLowerCase() : null;
    return this.service.change(commandActor(req),id.toLowerCase(),commandKey(key),{ scope,ticketId },
      textField(body,'reason',500).trim(),textField(body,'reference',200).trim());
  }

  @Post(':holdId/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Снять один запрет без удаления данных', description: 'Требуется retention.manage. Другие запреты продолжают действовать.' })
  @ApiHeader(keyHeader)
  @ApiBody({ schema: objectSchema(decision) })
  @ApiOkResponse({ schema: receipt })
  release(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Param('holdId', ParseUUIDPipe) holdId: string, @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    const body = bodyRecord(input, ['reason','reference']);
    return this.service.change(commandActor(req),id.toLowerCase(),commandKey(key),{ holdId: holdId.toLowerCase() },
      textField(body,'reason',500).trim(),textField(body,'reference',200).trim());
  }
}

@Module({ imports: [InfrastructureModule, AuthModule], controllers: [HoldsController], providers: [Holds] })
export class RetentionModule {}
