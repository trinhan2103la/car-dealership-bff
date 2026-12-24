import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
export const LEADS_RATE_LIMIT_VARIABLE = 'LEADS_RATE_LIMIT';
export const LEADS_RATE_WINDOW_VARIABLE = 'LEADS_RATE_WINDOW_MS';
export const LEADS_RATE_LIMIT_DEFAULT = 5;
export const LEADS_RATE_WINDOW_MS_DEFAULT = 10 * 60_000;
interface Bucket {
  count: number;
  resetAt: number;
}
/**
 * Giới hạn gửi Lead (Req 21.4): MỘT bucket theo IP dùng chung cho cả 3 endpoint `/api/public/leads/*`, tối đa 5 lần / 10 phút
 * (cửa sổ cố định bắt đầu từ lần gửi đầu). Là guard nên chạy TRƯỚC pipe/validate: request bị từ chối validation vẫn bị đếm.
 * Lần vượt → 429 ProblemDetails kèm `Retry-After` (giây nguyên dương), không gọi Core_API.
 *
 * IP lấy từ `req.ip` (Express, theo `trust proxy` = TRUST_PROXY_HOPS đã xác minh ở P1). Bộ nhớ trong tiến trình (ADR-007:
 * một instance); khởi động lại thì bucket về 0.
 */
@Injectable()
export class LeadsThrottlerGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();
  private readonly limit: number;
  private readonly windowMs: number;
  /** Cho test thay đồng hồ. */
  now: () => number = () => Date.now();
  constructor(config: ConfigService) {
    this.limit =
      positive(config.get<string>(LEADS_RATE_LIMIT_VARIABLE)) ??
      LEADS_RATE_LIMIT_DEFAULT;
    this.windowMs =
      positive(config.get<string>(LEADS_RATE_WINDOW_VARIABLE)) ??
      LEADS_RATE_WINDOW_MS_DEFAULT;
  }
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const key = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    const now = this.now();
    this.sweep(now);
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= this.limit) {
      res.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))),
      );
      throw new ThrottlerException();
    }
    bucket.count += 1;
    return true;
  }
  /** Dọn bucket hết hạn để Map không phình theo số IP. */
  private sweep(now: number) {
    if (this.buckets.size < 1000) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
function positive(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}
