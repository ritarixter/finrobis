import { RateLimitError } from './limits.js';
import type { AccessAudit } from './audit.js';
import { BadRequestException, Catch, HttpException, SetMetadata } from '@nestjs/common';
import type { ArgumentsHost, CanActivate, ExceptionFilter, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import type { OpenAPIObject, OperationObject, SchemaObject } from '@nestjs/swagger';

const errors: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', 'Check the request parameters and JSON fields.'],
  401: ['UNAUTHORIZED', 'Invalid credentials or session.'],
  403: ['FORBIDDEN', 'Access denied.'],
  404: ['NOT_FOUND', 'Resource not found.'],
  409: ['CONFLICT', 'The request conflicts with the current state or a previous request.'],
  413: ['PAYLOAD_TOO_LARGE', 'Body exceeds the configured limit for this route.'],
  414: ['URI_TOO_LONG', 'Request target exceeds 2048 bytes.'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'Unsupported content type, file format or encoding.'],
  429: ['RATE_LIMITED', 'Too many requests. Try again later.'],
  500: ['INTERNAL_ERROR', 'The service could not process the request.'],
  503: ['SERVICE_UNAVAILABLE', 'Service temporarily unavailable.'],
};

export function requestBounds(req: Request, _res: Response, next: NextFunction) {
  if (Buffer.byteLength(req.originalUrl) > 2048) return next(new HttpException('', 414));
  if (!req.path.startsWith('/api/v1/') || req.path === '/api/v1/') return next(new HttpException('', 404));
  if (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0) {
    if (req.method === 'GET' || req.method === 'HEAD') return next(new BadRequestException());
    const upload = req.method === 'POST' &&
      /^\/api\/v1\/documents\/customer\/clients\/[0-9a-f-]{36}\/requests\/[0-9a-f-]{36}\/files\/?$/i.test(req.path);
    if (!req.is(upload ? 'application/octet-stream' : 'application/json')) return next(new HttpException('',415));
  }
  next();
}

const fields = 'api:query-fields';
export const QueryFields = (...names: string[]) => SetMetadata(fields, names);

export class QueryGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const allowed = this.reflector.get<string[]>(fields, context.getHandler()) ?? [];
    for (const [key, value] of Object.entries(req.query)) {
      if (!allowed.includes(key) || typeof value !== 'string' || value.length > 128) {
        throw new BadRequestException();
      }
    }
    return true;
  }
}

function errorStatus(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  if (error instanceof URIError || error instanceof SyntaxError) return 400;
  if (error && typeof error === 'object' && 'status' in error &&
      typeof error.status === 'number' && [400, 413, 415].includes(error.status)) return error.status;
  if (error instanceof Error && (('code' in error &&
      ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '57014', '08006'].includes(String(error.code))) ||
      /connection terminated|timeout expired|query read timeout/i.test(error.message))) return 503;
  return 500;
}

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  constructor(private readonly audit: AccessAudit) {}

  async catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    if (res.headersSent) return;
    const status = errorStatus(error);
    let [code, message] = errors[status] ?? errors[500]!;
    const unavailable = status === 503 && req.route?.path === '/api/v1/health/ready';
    if (status === 404 && /^\/api\/v(?!1\/)[0-9]+(?:\/|$)/.test(req.path)) {
      code = 'UNSUPPORTED_VERSION';
      message = 'Unsupported API version. Use /api/v1.';
    }
    if (unavailable) code = 'DEPENDENCY_UNAVAILABLE';
    // No definitive failure claim after loss of a write acknowledgement.
    if (req.method === 'POST' && status >= 500 && !(error instanceof HttpException)) {
      code = 'OUTCOME_UNKNOWN';
      message = 'Check the original result using the request ID. For keyed commands retry only with the same key and payload.';
    }
    if (error instanceof RateLimitError) res.setHeader('Retry-After', error.retryAfter);
    res.locals.errorCode = code;
    await this.audit.rejected(req, status);
    res.status(status).json({
      statusCode: status, code, message, requestId: res.locals.requestId,
      ...(unavailable ? { status: 'unavailable' } : {}),
    });
  }
}

export function objectSchema(properties: Record<string, SchemaObject>, optional: string[] = []): SchemaObject {
  return { type: 'object', additionalProperties: false, properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)) };
}

export function pageSchema(name: string, items: SchemaObject): SchemaObject {
  return objectSchema({ [name]: { type: 'array', maxItems: 50, items }, nextCursor: cursor });
}

export const uuid = { type: 'string', format: 'uuid' } as const;
export const timestamp = { type: 'string', format: 'date-time' } as const;
export const cursor = { ...uuid, nullable: true };
export const afterQuery = {
  name: 'after', required: false, schema: uuid,
  description: 'Передайте nextCursor предыдущей страницы. До 50 записей за запрос.',
};

export function documentContract(document: OpenAPIObject): OpenAPIObject {
  document.components ??= {};
  document.components.schemas ??= {};
  document.components.schemas.ApiError = {
    type: 'object', required: ['statusCode', 'code', 'message', 'requestId'],
    properties: {
      statusCode: { type: 'integer' }, code: { type: 'string',
        enum: [...Object.values(errors).map(([code]) => code), 'DEPENDENCY_UNAVAILABLE', 'OUTCOME_UNKNOWN', 'UNSUPPORTED_VERSION'] },
      message: { type: 'string' }, requestId: uuid, status: { type: 'string', enum: ['unavailable'] },
    },
  };
  for (const path of Object.values(document.paths)) {
    for (const method of ['get', 'post', 'delete', 'patch', 'put'] as const) {
      const op: OperationObject | undefined = path[method];
      if (!op) continue;
      const statuses = [400, 414, 429, 500, 503];
      if (op.security?.length) statuses.push(401, 403, 404);
      if (method === 'post') statuses.push(409, 413, 415);
      for (const status of statuses) {
        const response = op.responses[status] ??= { description: errors[status]![1] };
        if (status === 429 && !('$ref' in response)) {
          response.headers = { 'Retry-After': { schema: { type: 'integer', minimum: 1 }, description: 'Ожидание в секундах' } };
        }
        if (!('$ref' in response)) response.content ??= {
          'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
        };
      }
      for (const response of Object.values(op.responses)) {
        if (response && !('$ref' in response)) {
          response.headers = { ...response.headers, 'X-Request-Id': { description: 'Номер запроса для поддержки', schema: uuid } };
        }
      }
    }
  }
  return document;
}
