import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import { AuditRead } from '../http/audit.js';
import { afterQuery, cursor, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { ApiPeriod, period } from '../http/period.js';
import { bodyRecord, SessionAudience, SessionGuard, textField } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';
import { RelationshipsService } from './relationships.service.js';

const optionalId = new ParseUUIDPipe({ optional: true });
const name = { type: 'string' };
const version = { type: 'integer', minimum: 1 };
const nullableId = { ...uuid, nullable: true };
const decision = {
  managerId: nullableId, reason: { type: 'string', minLength: 1, maxLength: 500 },
  reference: { type: 'string', minLength: 1, maxLength: 200 },
};

@ApiTags('Client relationships')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('backoffice/clients/:clientId/relationships')
export class RelationshipsController {
  constructor(@Inject(RelationshipsService) private readonly service: RelationshipsService) {}

  @Get()
  @AuditRead('client.relationships.read')
  @ApiOperation({ summary: 'Действующие представители и ответственный менеджер',
    description: 'Требуются client.read и client.relationships.read. Представители идут по UUID связи. manager равен null без назначения. eligible показывает, может ли сотрудник сейчас вести клиента.' })
  @QueryFields('after')
  @ApiQuery(afterQuery)
  @ApiOkResponse({ schema: objectSchema({
    version: { type: 'integer', minimum: 0 },
    manager: { ...objectSchema({ userId: uuid, fullName: name, eligible: { type: 'boolean' } }), nullable: true },
    memberships: { type: 'array', maxItems: 50, items: objectSchema({ id: uuid, userId: uuid, fullName: name, startedAt: timestamp }) },
    nextCursor: cursor,
  }) })
  view(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string, @Query('after', optionalId) after?: string) {
    return this.service.view(commandActor(req), id.toLowerCase(), after);
  }

  @Post('manager')
  @HttpCode(200)
  @ApiOperation({ summary: 'Назначить, заменить или снять менеджера',
    description: 'Дополнительно требуется client.manager.assign. Сотрудник должен иметь client.manager.eligible для этого клиента. Укажите version из GET и ссылку на решение. Для снятия передайте managerId равным null. Назначение не даёт прав доступа.' })
  @ApiHeader(keyHeader)
  @ApiBody({ schema: objectSchema({ ...decision, version: { type: 'integer', minimum: 0, maximum: 2147483646 } }) })
  @ApiOkResponse({ schema: objectSchema({ decisionId: uuid, version }) })
  async decide(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    const body = bodyRecord(input,['managerId','version','reason','reference']);
    const expected = body.version;
    if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0 || expected > 2147483646) {
      throw new BadRequestException();
    }
    const manager = body.managerId === null ? null :
      (await new ParseUUIDPipe().transform(textField(body,'managerId',36), { type: 'body' }))!.toLowerCase();
    return this.service.decide(commandActor(req),id.toLowerCase(),commandKey(key),manager,expected,
      textField(body,'reason',500).trim(),textField(body,'reference',200).trim());
  }

  @Get('manager/history')
  @AuditRead('client.manager.history')
  @ApiOperation({ summary: 'История решений по менеджеру от новых к старым', description: 'Нужны те же права, что для назначения. Период по дате записи.' })
  @ApiPeriod()
  @ApiQuery(afterQuery)
  @QueryFields('from','to','after')
  @ApiOkResponse({ schema: pageSchema('decisions',objectSchema({
    ...decision, id: uuid, previousManagerId: nullableId, version, decidedBy: uuid, recordedAt: timestamp,
  })) })
  history(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('after', optionalId) after?: string) {
    return this.service.history(commandActor(req),id.toLowerCase(),period(from,to),after);
  }
}
