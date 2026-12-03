import {
  BadRequestException, Body, Controller, Get, Header, Headers, Inject, Param, ParseUUIDPipe,
  Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { bodyRecord, SessionAudience, SessionGuard, textField } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { categories, queues, statuses, SupportService } from './support.service.js';
import type { SupportCommand } from './support.service.js';

const idempotencyHeader = { name: 'Idempotency-Key', required: true };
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
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'status', enum: statuses, required: false })
  @ApiQuery({ name: 'queue', enum: queues, required: false })
  @ApiQuery({ name: 'after', type: String, required: false })
  list(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query('status') status?: string, @Query('queue') queue?: string, @Query('after', optionalCursor) after?: string,
  ) {
    return this.support.list(
      req.session, clientId.toLowerCase(),
      status === undefined ? undefined : choice(status, statuses, 'status'),
      queue === undefined ? undefined : choice(queue, queues, 'queue'), after,
    );
  }

  @Get(':ticketId')
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'after', type: String, required: false })
  view(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string, @Query('after', optionalCursor) after?: string,
  ) {
    return this.support.view(req.session, clientId.toLowerCase(), ticketId.toLowerCase(), after);
  }

  @Post()
  @ApiHeader(idempotencyHeader)
  @ApiBody({ schema: {
    type: 'object', required: ['category', 'subject', 'message'], properties: {
      category: { type: 'string', enum: [...categories] },
      subject: { type: 'string', maxLength: 160 }, message: { type: 'string', maxLength: 4000 },
      operationId: { type: 'string', format: 'uuid' },
    },
  } })
  async create(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown,
  ) {
    const body = bodyRecord(input);
    return this.mutate(req, clientId, key, {
      kind: 'created',
      category: choice(body.category, categories, 'category'),
      subject: content(body, 'subject', 160),
      body: content(body, 'message', 4000),
      operationId: body.operationId === undefined ? undefined : await parseOperationId(body),
    });
  }

  @Post(':ticketId/:action')
  @ApiHeader(idempotencyHeader)
  @ApiParam({ name: 'action', enum: ['reply', 'note', 'status', 'escalate', 'link-operation'] })
  @ApiBody({ schema: { oneOf: [
    { type: 'object', required: ['message'], properties: { message: { type: 'string', maxLength: 4000 } } },
    { type: 'object', required: ['operationId'], properties: { operationId: { type: 'string', format: 'uuid' } } },
    { type: 'object', required: ['status', 'version', 'reason'], properties: {
      status: { type: 'string', enum: [...statuses] }, version: { type: 'integer', minimum: 1 },
      reason: { type: 'string', maxLength: 500 },
    } },
    { type: 'object', required: ['queue', 'version', 'reason'], properties: {
      queue: { type: 'string', enum: [...queues] }, version: { type: 'integer', minimum: 1 },
      reason: { type: 'string', maxLength: 500 },
    } },
  ] } })
  async update(
    @Req() req: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string, @Param('action') action: string,
    @Headers('idempotency-key') key: unknown, @Body() input: unknown,
  ) {
    const body = bodyRecord(input);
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
    if (typeof key !== 'string' || !/^[A-Za-z0-9_.:-]{16,128}$/.test(key)) {
      throw new BadRequestException('Invalid Idempotency-Key');
    }
    return this.support.mutate(req.session, clientId.toLowerCase(), key, body);
  }
}

@ApiTags('Support')
@ApiBearerAuth()
@SessionAudience('staff')
@UseGuards(SessionGuard)
@Controller('support/staff/queues')
export class SupportQueueController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Get(':queue/tickets')
  @Header('Cache-Control', 'no-store')
  @ApiParam({ name: 'queue', enum: queues })
  @ApiQuery({ name: 'status', enum: statuses, required: false })
  @ApiQuery({ name: 'after', type: String, required: false })
  list(
    @Req() req: SessionRequest, @Param('queue') queue: string,
    @Query('status') status?: string, @Query('after', optionalCursor) after?: string,
  ) {
    return this.support.listQueue(
      req.session, choice(queue, queues, 'queue'),
      status === undefined ? undefined : choice(status, statuses, 'status'), after,
    );
  }
}
