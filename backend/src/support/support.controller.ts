import { ApiReceiptLookup, receiptReference } from '../auth/receipts.js';
import { ApiPeriod, period } from '../http/period.js';
import { AuditRead } from '../http/audit.js';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import {
  BadRequestException, Body, Controller, Get, Header, Headers, Inject, Param, ParseUUIDPipe,
  Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { ApiResponseNoStatusOptions, SchemaObject } from '@nestjs/swagger';
import { bodyRecord, SessionAudience, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { afterQuery, cursor, objectSchema, pageSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import {
  categories, customerActivityFields, customerTicketFields, operationReferenceFields, queues,
  staffActivityFields, staffTicketFields, statuses, SupportService,
} from './support.service.js';
import {
  customerTicketExample, customerTicketsExample, staffTicketExample, staffTicketsExample,
} from './support.examples.js';
import type { SupportCommand } from './support.service.js';

const receipt = objectSchema({ ticketId: uuid, activityId: uuid });

// Every field a support response may contain. The customer and staff schemas are
// built from the same allow-lists the service uses, with additionalProperties: false.
const ticketProperties: Record<(typeof staffTicketFields)[number], SchemaObject> = {
  id: uuid, clientId: uuid, category: { type: 'string', enum: [...categories] }, subject: { type: 'string' },
  status: { type: 'string', enum: [...statuses] }, createdAt: timestamp,
  updatedAt: { ...timestamp, description: 'Для клиента — время последнего публичного изменения' },
  queue: { type: 'string', enum: [...queues] }, version: { type: 'integer', minimum: 1 },
};
const activityProperties: Record<(typeof staffActivityFields)[number], SchemaObject> = {
  id: uuid, audience: { type: 'string', enum: ['customer', 'staff'] }, body: { type: 'string' },
  kind: { type: 'string', enum: ['created', 'reply', 'status', 'escalated', 'operation_linked', 'note'] },
  createdAt: timestamp, actorId: uuid, detail: { type: 'object', nullable: true },
  noteQueue: { type: 'string', nullable: true, enum: [...queues, null] },
};
const operationProperties: Record<(typeof operationReferenceFields)[number], SchemaObject> = {
  id: uuid, recordedAt: timestamp, kind: { type: 'string',
    enum: ['fiat_deposit', 'fiat_withdrawal', 'crypto_deposit', 'crypto_withdrawal', 'conversion'] },
};

function only<K extends string>(source: Record<K, SchemaObject>, keys: readonly K[]) {
  return Object.fromEntries(keys.map((key) => [key, source[key]])) as Record<K, SchemaObject>;
}

function view(title: string, ticketKeys: readonly (typeof staffTicketFields)[number][],
  activityKeys: readonly (typeof staffActivityFields)[number][], description: string) {
  const ticket = only(ticketProperties, ticketKeys);
  const activity = only(activityProperties, activityKeys);
  if (title === 'Customer') activity.kind = { type: 'string', enum: ['created', 'reply'] };
  return {
    ticket: { ...objectSchema(ticket), title: `${title}Ticket`, description },
    activity: { ...objectSchema(activity), title: `${title}TicketActivity`, description },
    details: { ...objectSchema({
      ticket: objectSchema({ ...ticket, operation: objectSchema(operationProperties) }, ['operation']),
      activity: { type: 'array', maxItems: 50, items: objectSchema(activity) },
      nextCursor: cursor,
    }), title: `${title}TicketDetails`, description },
  };
}

export const customerView = view('Customer', customerTicketFields, customerActivityFields,
  'Ответ для audience=customer. Только публичные сообщения, без очереди, версии, автора и служебных деталей.');
export const staffView = view('Staff', staffTicketFields, staffActivityFields,
  'Ответ для audience=staff. Заметки видны только сотрудникам с доступом к очереди, где их оставили.');
export const customerTickets = { ...pageSchema('tickets', customerView.ticket), title: 'CustomerTicketPage' };
export const staffTickets = { ...pageSchema('tickets', staffView.ticket), title: 'StaffTicketPage' };
const queueSummary = { ...objectSchema({
  total: { type: 'integer', minimum: 0, description: 'Сумма по всем статусам' },
  byStatus: objectSchema(Object.fromEntries(statuses.map((status) => [status, { type: 'integer', minimum: 0 }]))),
}), title: 'SupportQueueSummary' };
const zeroStatuses = Object.fromEntries(statuses.map((status) => [status, 0]));

function byAudience(customer: SchemaObject, staff: SchemaObject, customerExample: unknown, staffExample: unknown, allowOverlap = false) {
  return {
    description: 'Состав полей зависит от audience в пути: customer или staff.',
    // Both list schemas accept an empty page. Cards remain mutually exclusive.
    schema: allowOverlap ? { anyOf: [customer, staff] } : { oneOf: [customer, staff] },
    examples: {
      customer: { summary: 'audience=customer', value: customerExample },
      staff: { summary: 'audience=staff', value: staffExample },
    },
  } as ApiResponseNoStatusOptions;
}

const orderQuery = { name: 'order', enum: ['oldest', 'newest'], required: false,
  description: 'По дате создания. По умолчанию сначала старые. Для продолжения сохраните порядок и фильтры.' };
const optionalCursor = new ParseUUIDPipe({ optional: true });

function choice<T extends string>(value: unknown, options: readonly T[], name: string): T {
  if (typeof value !== 'string' || !options.includes(value as T)) throw new BadRequestException(`Invalid ${name}`);
  return value as T;
}

function content(body: Record<string, unknown>, field: string, limit: number): string {
  const value = textField(body, field, limit).trim();
  if (value.includes('\0')) throw new BadRequestException(`Invalid ${field}`);
  return value;
}

async function parseOperationId(body: Record<string, unknown>): Promise<string> {
  const id = await new ParseUUIDPipe().transform(textField(body, 'operationId', 36), { type: 'body' });
  if (!id) throw new BadRequestException('Invalid operationId');
  return id.toLowerCase();
}

function expectedVersion(body: Record<string, unknown>): number {
  const value = body.version;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new BadRequestException('Invalid version');
  }
  return value;
}

@ApiTags('Support')
@ApiBearerAuth()
@ApiParam({ name: 'audience', enum: ['customer', 'staff'] })
@UseGuards(SessionGuard)
@Controller('support/:audience/clients/:clientId/tickets')
export class SupportController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Get()
  @AuditRead('support.list')
  @ApiOperation({ summary: 'Обращения клиента по дате создания. Фильтр queue доступен сотрудникам',
    description: 'operationId оставляет обращения, уже связанные с этой операцией клиента. Сотруднику для фильтра нужно право operation.reference.read, иначе 403. Неизвестная или чужая операция даёт пустой список. Для продолжения передавайте те же фильтры.' })
  @ApiOkResponse(byAudience(customerTickets, staffTickets, customerTicketsExample, staffTicketsExample, true))
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'status', enum: statuses, required: false })
  @ApiQuery({ name: 'queue', enum: queues, required: false })
  @ApiQuery({ name: 'operationId', required: false, schema: uuid, description: 'Номер операции клиента, связанной с обращением' })
  @ApiQuery({ name: 'category', enum: categories, required: false })
  @ApiQuery(afterQuery)
  @ApiPeriod()
  @ApiQuery(orderQuery)
  @QueryFields('after', 'status', 'queue', 'operationId', 'category', 'from', 'to', 'order')
  list(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('order') order?: string,
    @Query('status') status?: string, @Query('queue') queue?: string, @Query('after', optionalCursor) after?: string,
    @Query('operationId', optionalCursor) operationId?: string, @Query('category') category?: string,
  ) {
    return this.support.list(
      commandActor(req), clientId.toLowerCase(), period(from, to), choice(order ?? 'oldest', ['oldest','newest'], 'order'),
      status === undefined ? undefined : choice(status, statuses, 'status'),
      queue === undefined ? undefined : choice(queue, queues, 'queue'), after, operationId?.toLowerCase(),
      category === undefined ? undefined : choice(category, categories, 'category'),
    );
  }

  @Get(':ticketId')
  @AuditRead('support.read')
  @ApiOperation({ summary: 'Обращение и история от старых сообщений к новым', description: 'Клиенту видны только публичные сообщения. Сотруднику для ссылки на операцию нужно право operation.reference.read.' })
  @ApiOkResponse(byAudience(customerView.details, staffView.details, customerTicketExample, staffTicketExample))
  @Header('Cache-Control', 'no-store')
  @ApiQuery(afterQuery)
  @QueryFields('after')
  view(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string, @Query('after', optionalCursor) after?: string,
  ) {
    return this.support.view(commandActor(req), clientId.toLowerCase(), ticketId.toLowerCase(), after);
  }

  @Get(':ticketId/activity/:activityId')
  @AuditRead('support.activity.read')
  @ApiOperation({ summary: 'Одна запись истории обращения',
    description: 'Запись в том же виде, что в истории обращения. Действуют те же правила: клиенту видны только создание и публичные ответы, сотруднику — заметки своих очередей, а связь с операцией только с правом operation.reference.read. Скрытая запись и запись другого обращения дают одинаковый 404.' })
  @ApiOkResponse(byAudience(customerView.activity, staffView.activity, customerTicketExample.activity[1], staffTicketExample.activity[2]))
  @Header('Cache-Control', 'no-store')
  @QueryFields()
  activity(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string, @Param('activityId', ParseUUIDPipe) activityId: string,
  ) {
    return this.support.activity(commandActor(req), clientId.toLowerCase(), ticketId.toLowerCase(), activityId.toLowerCase());
  }

  @Post()
  @ApiOperation({ summary: 'Создать обращение для своего клиента или от имени поддержки' })
  @ApiCreatedResponse({ schema: receipt })
  @ApiHeader(keyHeader)
  @ApiBody({ schema: {
    type: 'object', additionalProperties: false, required: ['category', 'subject', 'message'], properties: {
      category: { type: 'string', enum: [...categories] },
      subject: { type: 'string', maxLength: 160 }, message: { type: 'string', maxLength: 4000 },
      operationId: { type: 'string', format: 'uuid' },
    },
  } })
  async create(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown,
  ) {
    const body = bodyRecord(input, ['category', 'subject', 'message', 'operationId']);
    return this.mutate(req, clientId, key, {
      kind: 'created',
      category: choice(body.category, categories, 'category'),
      subject: content(body, 'subject', 160),
      body: content(body, 'message', 4000),
      operationId: body.operationId === undefined ? undefined : await parseOperationId(body),
    });
  }

  @Post(':ticketId/:action')
  @ApiOperation({ summary: 'Добавить сообщение или изменить обращение', description: 'reply и note принимают message, link-operation — operationId. Только сотрудникам доступны note, status и escalate. Для status или escalate укажите version, reason и status либо queue соответственно.' })
  @ApiCreatedResponse({ schema: receipt })
  @ApiHeader(keyHeader)
  @ApiParam({ name: 'action', enum: ['reply', 'note', 'status', 'escalate', 'link-operation'] })
  @ApiBody({ schema: { oneOf: [
    { type: 'object', additionalProperties: false, required: ['message'], properties: { message: { type: 'string', maxLength: 4000 } } },
    { type: 'object', additionalProperties: false, required: ['operationId'], properties: { operationId: { type: 'string', format: 'uuid' } } },
    { type: 'object', additionalProperties: false, required: ['status', 'version', 'reason'], properties: {
      status: { type: 'string', enum: [...statuses] }, version: { type: 'integer', minimum: 1 },
      reason: { type: 'string', maxLength: 500 },
    } },
    { type: 'object', additionalProperties: false, required: ['queue', 'version', 'reason'], properties: {
      queue: { type: 'string', enum: [...queues] }, version: { type: 'integer', minimum: 1 },
      reason: { type: 'string', maxLength: 500 },
    } },
  ] } })
  async update(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string, @Param('action') action: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown,
  ) {
    const fields = action === 'status' ? ['status', 'version', 'reason']
      : action === 'escalate' ? ['queue', 'version', 'reason']
      : action === 'link-operation' ? ['operationId'] : ['message'];
    const body = bodyRecord(input, fields);
    const id = ticketId.toLowerCase();
    switch (action) {
      case 'reply':
      case 'note':
        return this.mutate(req, clientId, key, { kind: action, ticketId: id, body: content(body, 'message', 4000) });
      case 'link-operation':
        return this.mutate(req, clientId, key, {
          kind: 'operation_linked', ticketId: id, operationId: await parseOperationId(body), body: 'Operation linked',
        });
      case 'status':
        return this.mutate(req, clientId, key, {
          kind: 'status', ticketId: id, body: content(body, 'reason', 500),
          status: choice(body.status, statuses, 'status'), version: expectedVersion(body),
        });
      case 'escalate':
        return this.mutate(req, clientId, key, {
          kind: 'escalated', ticketId: id, body: content(body, 'reason', 500),
          queue: choice(body.queue, queues, 'queue'), version: expectedVersion(body),
        });
      default:
        throw new BadRequestException('Invalid ticket action');
    }
  }

  private mutate(req: SessionRequest, clientId: string, key: unknown, body: SupportCommand) {
    return this.support.mutate(commandActor(req), clientId.toLowerCase(), commandKey(key), body);
  }
}

@ApiTags('Command receipts')
@ApiBearerAuth()
@ApiParam({ name: 'audience',enum: ['customer','staff'] })
@UseGuards(SessionGuard)
@Controller('support/:audience/clients/:clientId')
export class SupportReceiptController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Get('receipt')
  @AuditRead('support.receipt.read')
  @ApiReceiptLookup()
  @ApiOperation({ summary: 'Найти квитанцию своего действия в поддержке',description: 'Проверяются текущий доступ к клиенту, очереди и обращению. Текста обращения в ответе нет.' })
  @ApiOkResponse({ schema: objectSchema({
    result: { type: 'string',enum: ['recorded'] },requestId: { ...uuid,nullable: true },
    ticketId: uuid,activityId: uuid,recordedAt: timestamp,
  }) })
  read(@Req() req: SessionRequest, @Param('clientId',ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: unknown,@Query('requestId',optionalCursor) requestId?: string) {
    return this.support.receipt(commandActor(req),id.toLowerCase(),receiptReference(key,requestId));
  }
}

@ApiTags('Support')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('support/staff/queues')
export class SupportQueueController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Get(':queue/tickets/summary')
  @AuditRead('support.queue.summary')
  @ApiOperation({ summary: 'Сколько обращений очереди на каждом этапе',
    description: 'Считаются все обращения выбранной очереди у клиентов, где у сотрудника действует право support.queue.{queue}. В ответе все шесть статусов, включая нулевые. Период from–to относится к дате создания. Тексты, имена и номера операций не возвращаются.' })
  @ApiOkResponse({ schema: queueSummary, examples: {
    filled: { summary: 'Есть обращения', value: { total: 52, byStatus: { ...zeroStatuses, open: 30, awaiting_customer: 12, awaiting_staff: 6, escalated: 1, resolved: 2, closed: 1 } } },
    empty: { summary: 'Пустая очередь', value: { total: 0, byStatus: zeroStatuses } },
  } } as ApiResponseNoStatusOptions)
  @Header('Cache-Control', 'no-store')
  @ApiParam({ name: 'queue', enum: queues })
  @ApiPeriod()
  @QueryFields('from', 'to')
  summary(@Req() req: SessionRequest, @Param('queue') queue: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.support.queueSummary(req.session, choice(queue, queues, 'queue'), period(from, to));
  }

  @Get(':queue/tickets')
  @AuditRead('support.queue')
  @ApiOperation({ summary: 'Общая очередь доступных сотруднику обращений по дате создания' })
  @ApiOkResponse({ schema: staffTickets, example: staffTicketsExample })
  @Header('Cache-Control', 'no-store')
  @ApiParam({ name: 'queue', enum: queues })
  @ApiQuery({ name: 'status', enum: statuses, required: false })
  @ApiQuery({ name: 'category', enum: categories, required: false })
  @ApiQuery(afterQuery)
  @ApiPeriod()
  @ApiQuery(orderQuery)
  @QueryFields('after', 'status', 'category', 'from', 'to', 'order')
  list(
    @Req() req: SessionRequest, @Param('queue') queue: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('order') order?: string,
    @Query('status') status?: string, @Query('after', optionalCursor) after?: string, @Query('category') category?: string,
  ) {
    return this.support.listQueue(
      req.session, choice(queue, queues, 'queue'), period(from, to), choice(order ?? 'oldest', ['oldest','newest'], 'order'),
      status === undefined ? undefined : choice(status, statuses, 'status'), after,
      category === undefined ? undefined : choice(category, categories, 'category'),
    );
  }
}
