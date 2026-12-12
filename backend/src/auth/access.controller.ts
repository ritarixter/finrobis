import { ApiPeriod, period } from '../http/period.js';
import { AuditRead } from '../http/audit.js';
import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { commandActor, keyHeader } from '../commands.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { AccessService } from './access.service.js';
import { bodyRecord, SessionAudience, SessionGuard, textField } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';

const decisionKey = { ...keyHeader, required: false,
  description: 'Для повтора сохраните ключ. Без ключа используются действие, адресат, область назначения и ссылка на решение.',
};
const clientSchema = objectSchema({
  id: uuid, kind: { type: 'string', enum: ['individual', 'business'] }, displayName: { type: 'string' },
  lifecycleStatus: { type: 'string' }, createdAt: timestamp,
});
const grantFields = {
  id: uuid, userId: uuid, profileCode: { type: 'string' }, clientId: { ...uuid, nullable: true },
  grantedAt: timestamp, grantedBy: { ...uuid, nullable: true }, grantReason: { type: 'string' },
  grantReference: { type: 'string' }, revokedAt: { ...timestamp, nullable: true }, revokedBy: { ...uuid, nullable: true },
  revokeReason: { type: 'string', nullable: true }, revokeReference: { type: 'string', nullable: true },
};
const grants = pageSchema('grants', objectSchema({ ...grantFields, userName: { type: 'string' }, roleCode: { type: 'string' } }));

const decisionFields = {
  reason: { type: 'string', maxLength: 500 },
  reference: { type: 'string', maxLength: 200 },
};

function decisionFrom(body: Record<string, unknown>) {
  return { reason: textField(body, 'reason', 500).trim(), reference: textField(body, 'reference', 200).trim() };
}

@ApiTags('Customer')
@ApiBearerAuth()
@SessionAudience('customer')
@UseGuards(SessionGuard)
@Controller('customer/clients')
export class CustomerAccessController {
  constructor(@Inject(AccessService) private readonly access: AccessService) {}

  @Get()
  @ApiOperation({ summary: 'Мои доступные клиенты после входа', description: 'В ответе только действующие связи, по возрастанию UUID. Используйте clients[].id как clientId. Пустой список не даёт доступа к клиентским действиям.' })
  @ApiQuery(afterQuery)
  @QueryFields('after')
  @ApiOkResponse({ schema: pageSchema('clients', clientSchema) })
  listOwn(@Req() request: SessionRequest, @Query('after', new ParseUUIDPipe({ optional: true })) after?: string) {
    return this.access.ownClients(request.session, after);
  }

  @Get(':clientId')
  @ApiOkResponse({ schema: clientSchema })
  @ApiOperation({ summary: 'Карточка клиента по действующей связи пользователя с клиентом' })
  @Header('Cache-Control', 'no-store')
  read(@Req() request: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string) {
    return this.access.readClient(request.session, clientId);
  }
}

@ApiTags('Backoffice')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('backoffice')
export class StaffAccessController {
  constructor(@Inject(AccessService) private readonly access: AccessService) {}

  @Get('clients/:clientId')
  @AuditRead('client.read')
  @ApiOkResponse({ schema: clientSchema })
  @ApiOperation({ summary: 'Карточка клиента для сотрудника с правом client.read' })
  @Header('Cache-Control', 'no-store')
  read(@Req() request: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string) {
    return this.access.readClient(request.session, clientId);
  }

  @Get('access/grants')
  @AuditRead('access.list')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List effective staff profile grants for access review' })
  @ApiQuery(afterQuery)
  @ApiOkResponse({ schema: grants, description: 'Для staff_access.manage, фильтр по дате выдачи, порядок по возрастанию UUID назначения' })
  @ApiPeriod()
  @QueryFields('after', 'from', 'to')
  listCurrent(
    @Req() request: SessionRequest,
    @Query('from') from?: string, @Query('to') to?: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ) {
    return this.access.listGrants(request.session.userId, null, period(from, to), after);
  }

  @Get('access/users/:userId/grants')
  @AuditRead('access.history')
  @ApiOperation({ summary: 'История назначений сотрудника' })
  @Header('Cache-Control', 'no-store')
  @ApiQuery(afterQuery)
  @ApiOkResponse({ schema: grants, description: 'Для staff_access.manage, фильтр по дате выдачи, порядок по возрастанию UUID назначения' })
  @ApiPeriod()
  @QueryFields('after', 'from', 'to')
  list(
    @Req() request: SessionRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query('from') from?: string, @Query('to') to?: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ) {
    return this.access.listGrants(request.session.userId, userId, period(from, to), after);
  }

  @ApiHeader(decisionKey)
  @Post('access/users/:userId/grants')
  @ApiOperation({ summary: 'Назначить профиль другому сотруднику', description: 'Требуется staff_access.manage. Для backoffice_admin.standard пропустите clientId. Для остальных профилей он обязателен.' })
  @ApiCreatedResponse({ schema: objectSchema(grantFields) })
  @Header('Cache-Control', 'no-store')
  @ApiBody({ schema: {
    type: 'object', additionalProperties: false, required: ['profileCode', 'reason', 'reference'],
    properties: { ...decisionFields, profileCode: { type: 'string', maxLength: 100 }, clientId: { type: 'string', format: 'uuid' } },
  } })
  async grant(@Req() request: SessionRequest, @Param('userId', ParseUUIDPipe) userId: string, @Body() input: unknown) {
    const body = bodyRecord(input, ['clientId', 'profileCode', 'reason', 'reference']);
    const clientId = body.clientId == null
      ? null
      : (await new ParseUUIDPipe().transform(textField(body, 'clientId', 36), { type: 'body' })) ?? null;
    return this.access.grant(commandActor(request), userId.toLowerCase(), textField(body, 'profileCode', 100),
      clientId?.toLowerCase() ?? null, decisionFrom(body), request.headers['idempotency-key'] as string | undefined);
  }

  @ApiHeader(decisionKey)
  @Post('access/grants/:grantId/revoke')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отозвать профиль другого сотрудника по решению администратора' })
  @ApiNoContentResponse({ description: 'Доступ отозван' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['reason', 'reference'], properties: decisionFields } })
  async revoke(@Req() request: SessionRequest, @Param('grantId', ParseUUIDPipe) grantId: string, @Body() input: unknown) {
    await this.access.revoke(commandActor(request), grantId.toLowerCase(), decisionFrom(bodyRecord(input, ['reason', 'reference'])),
      request.headers['idempotency-key'] as string | undefined);
  }
}
