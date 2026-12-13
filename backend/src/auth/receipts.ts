import { BadRequestException, Controller, ForbiddenException, Get, Headers, Inject, Injectable, NotFoundException, ParseUUIDPipe, Query, Req, UseGuards, applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Pool,PoolClient } from 'pg';
import { commandActor, commandKey, keyHeader, lockSession, transaction } from '../commands.js';
import type { Actor } from '../commands.js';
import { objectSchema, QueryFields, timestamp, uuid } from '../http/contract.js';
import { POSTGRES_POOL } from '../infrastructure.js';
import { SessionGuard } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';
import { customerScope, staffScope } from './client-scope.js';
import { digestToken } from './crypto.js';

export function receiptReference(key: unknown,requestId?: string) {
  if ((key === undefined) === (requestId === undefined)) throw new BadRequestException();
  return { keyHash: key === undefined ? null : digestToken(commandKey(key)),requestId: requestId ?? null };
}

export const ApiReceiptLookup = () => applyDecorators(
  ApiHeader({ ...keyHeader,required: false,description: 'Передайте прежний ключ или requestId, только один из них.' }),
  ApiQuery({ name: 'requestId',schema: uuid,required: false,description: 'Номер исходного запроса X-Request-Id' }),
  ApiNotFoundResponse({ description: 'Нет доступной квитанции. Запрос может ещё выполняться. Сохраняйте исходный ключ и параметры при повторе.' }),
  QueryFields('requestId'),
);

interface Stored {
  action: string;
  requestId: string;
  recordId: string;
  clientId: string | null;
  version: number | null;
  recordedAt: Date;
}

const requiredStaff = new Map<string,string[]>([
  ['retention.placed',['retention.manage']],
  ['retention.released',['retention.manage']],
  ['client.manager.change',['client.read','client.relationships.read','client.manager.assign']],
  ['operation.note.save',['operation.reference.read','operation.note.read','operation.note.write']],
  ['document.request',['document.request','document.metadata.read']],
]);

@Injectable()
export class ReceiptReader {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private async authorize(db: PoolClient,actor: Actor,receipt: Stored) {
    const { action,clientId,recordId } = receipt;
    if (actor.audience === 'staff') {
      if (action === 'access.grant' || action === 'access.revoke') {
        await lockSession(db,actor);
        const admin = await db.query(
          `SELECT 1 FROM auth.staff_profile_grants g JOIN auth.staff_profile_permissions p USING (profile_code)
           WHERE g.user_id=$1 AND g.client_id IS NULL AND g.revoked_at IS NULL
             AND p.permission='staff_access.manage' FOR SHARE OF g,p`,[actor.userId],
        );
        if (!admin.rowCount) throw new ForbiddenException();
        return;
      }
      const permissions = requiredStaff.get(action);
      if (!permissions || !clientId) throw new ForbiddenException();
      return staffScope(db,actor,clientId,permissions);
    }
    if (!clientId) throw new ForbiddenException();
    const membership = await customerScope(db,actor,clientId);
    const check = action === 'agreement.accept'
      ? 'SELECT 1 FROM agreements.documents WHERE id=$1 AND membership_id=$2'
      : action === 'document.upload'
        ? 'SELECT 1 FROM documents.files f JOIN documents.requests r ON r.id=f.request_id WHERE f.id=$1 AND r.membership_id=$2'
        : action === 'onboarding.save'
          ? `SELECT 1 FROM onboarding.draft_revisions d JOIN client_identity.clients c ON c.id=d.client_id
             WHERE d.id=$1 AND d.membership_id=$2 AND c.lifecycle_status='onboarding'`
          : null;
    if (!check || !(await db.query(check,[recordId,membership])).rowCount) throw new NotFoundException();
  }

  async read(actor: Actor,ref: ReturnType<typeof receiptReference>) {
    return transaction(this.pool,async db => {
      const { rows: [receipt] } = await db.query<Stored>(
        `SELECT request_id AS "requestId",action,record_id AS "recordId",client_id AS "clientId",
          version,recorded_at AS "recordedAt" FROM api.command_receipts
         WHERE actor_id=$1 AND audience=$2 AND (key_hash=$3 OR request_id=$4)`,
        [actor.userId,actor.audience,ref.keyHash,ref.requestId],
      );
      if (!receipt) throw new NotFoundException();
      await this.authorize(db,actor,receipt);
      if (actor.audience === 'staff') {
        await db.query(
          `INSERT INTO api.audit_events(request_id,actor_id,audience,client_id,action,record_id,result)
           VALUES ($1,$2,'staff',$3,'command.receipt.read',$4,'success')`,
          [actor.requestId,actor.userId,receipt.clientId,receipt.recordId],
        );
      }
      return { result: 'recorded',...receipt };
    });
  }
}

@ApiTags('Command receipts')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@ApiParam({ name: 'audience',enum: ['customer','staff'] })
@Controller('commands/:audience')
export class ReceiptController {
  constructor(@Inject(ReceiptReader) private readonly reader: ReceiptReader) {}

  @Get('receipt')
  @ApiOperation({ summary: 'Уточнить результат своей команды после потери ответа',
    description: 'Передайте только один идентификатор. Доступ проверяется заново. recorded подтверждает запись команды в базе. Для текущего состояния откройте саму запись. Для обращений используйте отдельную квитанцию поддержки.' })
  @ApiReceiptLookup()
  @ApiOkResponse({ schema: objectSchema({
    result: { type: 'string',enum: ['recorded'] },requestId: uuid,action: { type: 'string' },recordId: uuid,
    clientId: { ...uuid,nullable: true },version: { type: 'integer',nullable: true },recordedAt: timestamp,
  }) })
  read(@Req() req: SessionRequest,@Headers('idempotency-key') key: unknown,
    @Query('requestId',new ParseUUIDPipe({ optional: true })) requestId?: string) {
    return this.reader.read(commandActor(req),receiptReference(key,requestId));
  }
}
