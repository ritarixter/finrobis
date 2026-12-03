import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AccessService } from './access.service.js';
import { bodyRecord, SessionAudience, SessionGuard, textField } from './auth.http.js';
import type { SessionRequest } from './auth.http.js';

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

  @Get(':clientId')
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
  @Header('Cache-Control', 'no-store')
  read(@Req() request: SessionRequest, @Param('clientId', ParseUUIDPipe) clientId: string) {
    return this.access.readClient(request.session, clientId);
  }

  @Get('access/grants')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List effective staff profile grants for access review' })
  @ApiQuery({ name: 'after', required: false, type: String })
  listCurrent(
    @Req() request: SessionRequest,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ) {
    return this.access.listGrants(request.session.userId, null, after);
  }

  @Get('access/users/:userId/grants')
  @Header('Cache-Control', 'no-store')
  list(
    @Req() request: SessionRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query('after', new ParseUUIDPipe({ optional: true })) after?: string,
  ) {
    return this.access.listGrants(request.session.userId, userId, after);
  }

  @Post('access/users/:userId/grants')
  @Header('Cache-Control', 'no-store')
  @ApiBody({ schema: {
    type: 'object', required: ['profileCode', 'reason', 'reference'],
    properties: { ...decisionFields, profileCode: { type: 'string', maxLength: 100 }, clientId: { type: 'string', format: 'uuid' } },
  } })
  async grant(@Req() request: SessionRequest, @Param('userId', ParseUUIDPipe) userId: string, @Body() input: unknown) {
    const body = bodyRecord(input);
    const clientId = body.clientId == null
      ? null
      : (await new ParseUUIDPipe().transform(textField(body, 'clientId', 36), { type: 'body' })) ?? null;
    return this.access.grant(request.session.userId, userId, textField(body, 'profileCode', 100), clientId, decisionFrom(body));
  }

  @Post('access/grants/:grantId/revoke')
  @HttpCode(204)
  @ApiBody({ schema: { type: 'object', required: ['reason', 'reference'], properties: decisionFields } })
  async revoke(@Req() request: SessionRequest, @Param('grantId', ParseUUIDPipe) grantId: string, @Body() input: unknown) {
    await this.access.revoke(request.session.userId, grantId, decisionFrom(bodyRecord(input)));
  }
}
