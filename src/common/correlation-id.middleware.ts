import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * Chuẩn hóa Correlation_Id (header X-Correlation-Id), cùng quy ước với Core_API: hợp lệ (^[A-Za-z0-9_-]{1,128}$) thì giữ,
 * không thì sinh mới (chống log injection); gắn vào req cho logger và trả lại trong response header.
 */
export const CORRELATION_ID_HEADER = 'x-correlation-id';
export const CORRELATION_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export function resolveCorrelationId(incoming: unknown): string {
  if (typeof incoming === 'string' && CORRELATION_ID_REGEX.test(incoming)) {
    return incoming;
  }
  // 32 ký tự hex (bỏ dấu '-') -> hợp lệ với regex.
  return randomUUID().replace(/-/g, '');
}

type RequestWithCorrelation = IncomingMessage & { correlationId?: string };

/** Một Correlation_Id cho mỗi request: pino-http chạy trước middleware của Nest nên mã được gắn vào req ở lần đầu và dùng lại. */
export function ensureCorrelationId(req: IncomingMessage): string {
  const r = req as RequestWithCorrelation;
  if (r.correlationId) return r.correlationId;
  const incoming = req.headers?.[CORRELATION_ID_HEADER];
  r.correlationId = resolveCorrelationId(
    Array.isArray(incoming) ? incoming[0] : incoming,
  );
  return r.correlationId;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    res.setHeader('X-Correlation-Id', ensureCorrelationId(req));
    next();
  }
}
