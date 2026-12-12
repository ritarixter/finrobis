import { AuditRead } from '../http/audit.js';
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { bodyRecord, SessionAudience, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import { objectSchema, timestamp, uuid } from '../http/contract.js';
import { OperationNotes } from './notes.service.js';

const version = { type: 'integer', minimum: 1, maximum: 2147483647 };
const content = { type: 'string', minLength: 1, maxLength: 2000, example: 'Уточнить номер обращения у коллеги' };
const note = objectSchema({ content, version, updatedBy: uuid, updatedAt: timestamp });

@ApiTags('Operation notes')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('backoffice/clients/:clientId/operations/:operationId/note')
export class OperationNoteController {
  constructor(@Inject(OperationNotes) private readonly notes: OperationNotes) {}

  @Get()
  @AuditRead('operation.note.read')
  @ApiOperation({ summary: 'Открыть служебную заметку к операции', description: 'Требуются operation.reference.read и operation.note.read для клиента. Если заметки ещё нет, note равно null.' })
  @ApiOkResponse({ schema: objectSchema({ operationId: uuid, note: { ...note, nullable: true } }) })
  read(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('operationId', ParseUUIDPipe) operationId: string) {
    return this.notes.read(commandActor(req), clientId.toLowerCase(), operationId.toLowerCase());
  }

  @Post()
  @HttpCode(200)
  @ApiHeader(keyHeader)
  @ApiOperation({ summary: 'Создать или обновить единственную заметку', description: 'Нужно также operation.note.write. Для создания укажите version 0. Для изменения укажите текущую версию. При конфликте 409 перечитайте заметку. Не вводите пароли, ключи или документы.' })
  @ApiBody({ schema: objectSchema({ content, version: { ...version, minimum: 0, maximum: 2147483646, example: 0 } }) })
  @ApiOkResponse({ schema: objectSchema({ operationId: uuid, version }) })
  save(@Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('operationId', ParseUUIDPipe) operationId: string, @Headers('idempotency-key') key: unknown, @Body() input: unknown) {
    const body = bodyRecord(input, ['version', 'content']);
    const expected = body.version;
    if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0 || expected > 2147483646) {
      throw new BadRequestException();
    }
    return this.notes.save(commandActor(req), clientId.toLowerCase(), operationId.toLowerCase(),
      commandKey(key), expected, textField(body, 'content', 2000).trim());
  }
}
