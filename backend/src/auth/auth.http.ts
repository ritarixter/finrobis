import { BadRequestException, Body, Controller, Get, Header, HttpCode, Inject, Injectable, Param, Post, Req, SetMetadata, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import type { Audience, Session } from './auth.service.js';

const AUDIENCE = 'session:audience';
export const SessionAudience = (audience: Audience) => SetMetadata(AUDIENCE, audience);

export type SessionRequest = Request & { session: Session; sessionToken: string };

function audienceOf(value: unknown): Audience {
  if (value === 'customer' || value === 'staff') return value;
  throw new BadRequestException('Invalid audience');
}

export function bodyRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Expected a JSON object');
  }
  return value as Record<string, unknown>;
}

export function textField(body: Record<string, unknown>, name: string, maxLength: number): string {
  const value = body[name];
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new BadRequestException(`Invalid ${name}`);
  }
  return value;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const fixedAudience = this.reflector.getAllAndOverride<Audience>(AUDIENCE, [
      context.getHandler(), context.getClass(),
    ]);
    const audience = fixedAudience ?? audienceOf(request.params.audience);
    const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
    if (!token) throw new UnauthorizedException('Invalid session');
    request.session = await this.auth.authenticate(token, audience);
    request.sessionToken = token;
    return true;
  }
}

@ApiTags('Authentication')
@ApiParam({ name: 'audience', enum: ['customer', 'staff'] })
@Controller('auth/:audience')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login')
  @ApiOperation({ summary: 'Sign in with a password and authenticator code' })
  @ApiOkResponse({ schema: {
    type: 'object', required: ['userId', 'audience', 'expiresAt', 'token'], properties: {
      userId: { type: 'string', format: 'uuid' },
      audience: { type: 'string', enum: ['customer', 'staff'] },
      expiresAt: { type: 'string', format: 'date-time' },
      token: { type: 'string', description: 'Paste this value into Authorize without the Bearer prefix' },
    },
  } })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials or a reused authenticator code' })
  @ApiResponse({ status: 429, description: 'Too many login attempts' })
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ schema: {
    type: 'object', required: ['email', 'password', 'otp'],
    properties: {
      email: { type: 'string', format: 'email', maxLength: 254 },
      password: { type: 'string', format: 'password', maxLength: 256 },
      otp: { type: 'string', pattern: '^\\d{6}$' },
    },
  } })
  async login(@Param('audience') value: string, @Body() input: unknown, @Req() request: Request) {
    const body = bodyRecord(input);
    const email = textField(body, 'email', 254).trim();
    const password = textField(body, 'password', 256);
    const otp = textField(body, 'otp', 6);
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || Buffer.byteLength(password) > 256 || !/^\d{6}$/.test(otp)) {
      throw new BadRequestException('Invalid login input');
    }
    return this.auth.login(audienceOf(value), email, password, otp, request.ip ?? 'unknown');
  }

  @Get('me')
  @ApiOperation({ summary: 'Get the current session' })
  @ApiUnauthorizedResponse({ description: 'Missing, expired or invalid session' })
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  @Header('Cache-Control', 'no-store')
  me(@Req() request: SessionRequest): Session {
    return request.session;
  }

  @Post('logout')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  @HttpCode(204)
  async logout(@Req() request: SessionRequest): Promise<void> {
    await this.auth.logout(request.sessionToken, request.session.audience);
  }
}
