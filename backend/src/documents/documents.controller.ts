import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import { bodyRecord, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import { AuditRead } from '../http/audit.js';
import { afterQuery, cursor, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { ApiPeriod, period } from '../http/period.js';
import { fileFormats } from './crypto.js';
import { categories, DocumentsService, statuses } from './documents.service.js';

const optionalId = new ParseUUIDPipe({ optional: true });
const category = { type: 'string', enum: categories };
const mediaType = { type: 'string', enum: [...fileFormats] };
const policy = {
  formats: { type: 'array', items: mediaType },
  maxBytes: { type: 'integer', minimum: 0, description: 'Ноль при отключённом приёме' },
};
const summary = objectSchema({
  id: uuid, membershipId: uuid, category, requestedAt: timestamp, revision: { type: 'integer', minimum: 0 },
  fileId: { ...uuid,nullable: true }, uploadedAt: { ...timestamp,nullable: true },
  status: { type: 'string', enum: statuses },
});
const file = objectSchema({
  id: uuid, revision: { type: 'integer', minimum: 1 }, uploadedAt: timestamp, mediaType,
  sizeBytes: { type: 'integer', minimum: 1 }, status: { type: 'string', enum: statuses.slice(1) },
});

@ApiTags('Private documents')
@ApiBearerAuth()
@ApiParam({ name: 'audience', enum: ['customer','staff'] })
@UseGuards(SessionGuard)
@Controller('documents/:audience/clients/:clientId')
export class DocumentsController {
  constructor(@Inject(DocumentsService) private readonly service: DocumentsService) {}

  @Get('requests')
  @AuditRead('document.requests.read')
  @ApiOperation({ summary: 'Запросы документов от новых к старым',
    description: 'Клиент видит свои запросы. Сотруднику нужно document.metadata.read. Период по дате запроса. clean означает успешную проверку файла на безопасность. Решения по анкете принимаются отдельно.' })
  @ApiPeriod()
  @ApiQuery({ name: 'status', enum: statuses, required: false })
  @ApiQuery(afterQuery)
  @QueryFields('after','status','from','to')
  @ApiOkResponse({ schema: objectSchema({ requests: { type: 'array',items: summary,maxItems: 50 },nextCursor: cursor,...policy }) })
  list(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string, @Query('status') status?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('after',optionalId) after?: string) {
    return this.service.list(commandActor(req),id.toLowerCase(),period(from,to),status,after);
  }

  @Post('requests')
  @HttpCode(200)
  @ApiOperation({ summary: 'Запросить документ у представителя клиента',
    description: 'Только staff с document.request и document.metadata.read. Передайте id связи из relationships и ссылку на решение. Без политики приёма файлов возвращается 503.' })
  @ApiHeader(keyHeader)
  @ApiBody({ schema: objectSchema({ membershipId: uuid, category, reference: { type: 'string',minLength: 1,maxLength: 200 } }) })
  @ApiOkResponse({ schema: objectSchema({ documentRequestId: uuid,...policy }) })
  async create(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    if (req.session.audience !== 'staff') throw new ForbiddenException();
    const body = bodyRecord(input,['membershipId','category','reference']);
    const membership = await new ParseUUIDPipe().transform(textField(body,'membershipId',36),{ type: 'body' });
    return this.service.request(commandActor(req),id.toLowerCase(),commandKey(key),membership!.toLowerCase(),
      textField(body,'category',20),textField(body,'reference',200).trim());
  }

  @Get('requests/:documentRequestId')
  @AuditRead('document.request.read')
  @ApiOperation({ summary: 'Получить запрос документа' })
  @ApiOkResponse({ schema: summary })
  getRequest(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Param('documentRequestId', ParseUUIDPipe) documentRequestId: string) {
    return this.service.getRequest(commandActor(req),id.toLowerCase(),documentRequestId.toLowerCase());
  }

  @Get('requests/:documentRequestId/files')
  @AuditRead('document.versions.read')
  @ApiOperation({ summary: 'История версий от новых к старым',
    description: 'Для сотрудника требуется document.metadata.read. Отклонённая замена не удаляет предыдущую версию.' })
  @ApiQuery(afterQuery)
  @QueryFields('after')
  @ApiOkResponse({ schema: pageSchema('files',file) })
  versions(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Param('documentRequestId', ParseUUIDPipe) documentRequestId: string, @Query('after',optionalId) after?: string) {
    return this.service.versions(commandActor(req),id.toLowerCase(),documentRequestId.toLowerCase(),after);
  }

  @Post('requests/:documentRequestId/files')
  @HttpCode(200)
  @ApiOperation({ summary: 'Передать файл в карантин',
    description: 'Только customer. Передайте двоичный файл с Content-Length. Допустимый размер и форматы указаны в запросах документов. Укажите текущий revision, для первого файла 0. До завершения проверки замена недоступна. При 409 обновите список.' })
  @ApiHeader(keyHeader)
  @ApiHeader({ name: 'X-Document-Revision', required: true, schema: { type: 'integer',minimum: 0,maximum: 2147483646,example: 0 } })
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiOkResponse({ schema: objectSchema({ fileId: uuid,revision: { type: 'integer',minimum: 1 } }) })
  upload(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Param('documentRequestId', ParseUUIDPipe) documentRequestId: string,
    @Headers('idempotency-key') key: unknown, @Headers('x-document-revision') revision?: string) {
    if (req.session.audience !== 'customer') throw new ForbiddenException();
    if (!revision || !/^(0|[1-9]\d{0,9})$/.test(revision) || Number(revision) >= 2147483647) throw new BadRequestException();
    return this.service.upload(commandActor(req),id.toLowerCase(),documentRequestId.toLowerCase(),
      Number(revision),commandKey(key),req);
  }

  @Get('files/:fileId/download')
  @ApiOperation({ summary: 'Скачать проверенную версию',
    description: 'Владелец или сотрудник с document.metadata.read и document.download. Карантинные, заблокированные и чужие файлы возвращают 404. Доступ проверяется при каждом запросе.' })
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ schema: { type: 'string',format: 'binary' } })
  async download(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string) {
    const bytes = await this.service.download(commandActor(req),id.toLowerCase(),fileId.toLowerCase());
    return new StreamableFile(bytes,{ type: 'application/octet-stream',disposition: 'attachment; filename="document.bin"',length: bytes.length });
  }
}
