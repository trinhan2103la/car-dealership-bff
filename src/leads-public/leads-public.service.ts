import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  CoreApiClient,
  CoreApiHttpError,
  unwrap,
} from '../core-api/core-api.client.js';
import {
  CoreLeadBody,
  honeypotBody,
  isHoneypot,
  LeadKind,
  parseLead,
} from './leads-public.schema.js';
export interface SubmitLeadResult {
  referenceCode: string;
}
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Mã giả cùng dạng mã thật `LD-yyMM-XXXXXX` (tháng theo GMT+7) cho request honeypot mà Core_API không nhận. */
export function fakeReferenceCode(now = new Date()): string {
  const local = new Date(now.getTime() + 7 * 3600_000);
  const yy = String(local.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  let tail = '';
  for (let i = 0; i < 6; i++) tail += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `LD-${yy}${mm}-${tail}`;
}
/**
 * Gửi Lead sang Core_API `POST /api/leads/public` bằng Service_Credential scope `bff`, KHÔNG kèm Admin_User.
 * - Dữ liệu sai → 400 theo trường, không gọi Core_API.
 * - Honeypot → gọi Core_API với `honeypot=true`, phản hồi giống thật; Core từ chối thì trả mã giả.
 * - Core_API 400 → giữ nguyên lỗi theo trường; 5xx/timeout (10 s) → lỗi 502/504 KHÔNG có mã tham chiếu.
 * Không log body (họ tên, SĐT, email là dữ liệu cá nhân).
 */
@Injectable()
export class LeadsPublicService {
  constructor(private readonly core: CoreApiClient) {}
  async submit(kind: LeadKind, body: unknown, correlationId?: string): Promise<SubmitLeadResult> {
    const honeypot = isHoneypot(body);
    const payload = honeypot ? honeypotBody(kind, body) : parseLead(kind, body);
    try {
      const result = unwrap<SubmitLeadResult>(await this.send(payload, correlationId));
      return { referenceCode: result.referenceCode };
    } catch (error) {
      if (honeypot && error instanceof CoreApiHttpError && error.status < 500) {
        return { referenceCode: fakeReferenceCode() };
      }
      throw error;
    }
  }
  private send(payload: CoreLeadBody, correlationId?: string) {
    return this.core
      .for({ correlationId: correlationId ?? 'unknown' })
      .POST('/api/leads/public', { body: payload as never });
  }
}
