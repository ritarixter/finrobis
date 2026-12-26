import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { bodyRecord, SessionAudience, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import { AuditRead } from '../http/audit.js';
import { afterQuery, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { AgreementsService, categories } from './agreements.service.js';

const version = { type: 'string', minLength: 1, maxLength: 64 };
const sha256 = { type: 'string', pattern: '^[a-f0-9]{64}$', description: 'SHA-256 точного текста в UTF-8' };
const fields = {
  id: uuid, code: { type: 'string' }, category: { type: 'string', enum: [...categories] }, version, sha256,
  title: { type: 'string' }, locale: { type: 'string' }, issuedAt: timestamp, acceptedAt: { ...timestamp, nullable: true },
  replaces: { ...uuid, nullable: true }, current: { type: 'boolean' },
};
@ApiTags('Agreements')
@ApiBearerAuth()
@SessionAudience('customer')
@UseGuards(SessionGuard)
@Controller('customer/clients/:clientId/agreements')
export class AgreementsController {
  constructor(@Inject(AgreementsService) private readonly agreements: AgreementsService) {}

  @Get()
  @ApiOperation({ summary: 'Условия и предупреждения физлица от новых к старым',
    description: 'Доступны версии для действующей связи пользователя с клиентом. current означает актуальную редакцию. acceptedAt показывает время принятия.' })
  @ApiQuery(afterQuery)
  @QueryFields('after')
  @ApiOkResponse({ schema: pageSchema('documents', objectSchema(fields)) })
  list(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string) {
    return this.agreements.list(commandActor(req), clientId.toLowerCase(), after);
  }

  @Get(':documentId')
  @ApiOperation({ summary: 'Получить точный текст одной версии', description: 'Показывайте content как обычный текст без интерпретации HTML.' })
  @ApiOkResponse({ schema: objectSchema({ ...fields, content: { type: 'string' } }) })
  read(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string) {
    return this.agreements.read(commandActor(req), clientId.toLowerCase(), documentId.toLowerCase());
  }

  @Get(':documentId/acceptance')
  @AuditRead('agreement.acceptance.read')
  @ApiOperation({ summary: 'Получить подтверждение принятой версии условий',
    description: 'requestId в ответе относится к исходному подтверждению, а заголовок X-Request-Id — к текущему запросу.' })
  @ApiOkResponse({ schema: objectSchema({ documentId: uuid, version, sha256, requestId: uuid, acceptedAt: timestamp }) })
  acceptance(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string) {
    return this.agreements.acceptance(commandActor(req), clientId.toLowerCase(), documentId.toLowerCase());
  }

  @Post(':documentId/accept')
  @HttpCode(200)
  @ApiHeader(keyHeader)
  @ApiOperation({ summary: 'Подтвердить конкретную версию условий',
    description: 'После явного согласия передайте version и sha256 показанной редакции. Повторите запрос с тем же ключом для получения прежней квитанции. При 409 перечитайте документ. Принятие не активирует финансовые функции.' })
  @ApiBody({ schema: objectSchema({ accepted: { type: 'boolean', enum: [true] }, version, sha256 }) })
  @ApiOkResponse({ schema: objectSchema({ documentId: uuid, version, sha256, requestId: uuid, acceptedAt: timestamp }) })
  accept(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string, @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    const body = bodyRecord(input, ['accepted', 'version', 'sha256']);
    const hash = textField(body, 'sha256', 64);
    if (body.accepted !== true || !/^[a-f0-9]{64}$/.test(hash)) throw new BadRequestException();
    return this.agreements.accept(commandActor(req), clientId.toLowerCase(), documentId.toLowerCase(),
      textField(body, 'version', 64), hash, commandKey(key));
  }
}
