import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('API');

// Export only bounded labels and server-generated references. Never log the
// actual URL, headers, query string, body, exception or session identifiers.
export function observeRequest(req: Request, res: Response, next: NextFunction) {
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('Cache-Control', 'no-store');
  const started = performance.now();
  res.once('close', () => {
    const route: unknown = req.route?.path;
    const pattern = typeof route === 'string' && route.startsWith('/api/v1/') ? route : 'unmatched';
    const method = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(req.method) ? req.method : 'other';
    const status = res.writableFinished ? res.statusCode : 499;
    const entry = {
      event: 'api_request', service: 'finrobis-api', requestId, at: new Date().toISOString(),
      route: pattern, method, status, durationMs: Math.round((performance.now() - started) * 100) / 100,
      outcome: status === 499 ? 'DISCONNECTED' : res.locals.errorCode ?? (status < 400 ? 'OK' : 'ERROR'),
    };
    if (status >= 500) logger.error(entry);
    else if (status === 401 || status === 403 || status === 429 || status === 499) logger.warn(entry);
    else logger.log(entry);
  });
  next();
}
