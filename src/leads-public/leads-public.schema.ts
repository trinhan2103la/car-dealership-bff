import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { normalizePhone } from './phone-normalizer.js';
/** Ba loại Lead công khai, tên đường dẫn → `type` của Core_API. */
export const LEAD_KINDS = {
  consultation: 'Consultation',
  'test-drive': 'TestDrive',
  'showroom-contact': 'ShowroomContact',
} as const;
export type LeadKind = keyof typeof LEAD_KINDS;
/** ISO 8601 có ngày, giờ:phút và offset bắt buộc (`Z` hoặc `±hh:mm`). Thiếu offset bị từ chối (Req 5.4). */
const ISO_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,7})?)?(?:Z|[+-]\d{2}:\d{2})$/;
export function isIsoWithOffset(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_WITH_OFFSET.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}
const optionalText = (max: number, message: string) =>
  z
    .string({ error: message })
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => (v === '' ? undefined : v));
const guid = (message: string) => z.guid({ error: message });
const base = {
  fullName: z
    .string({ error: 'Nhập họ tên.' })
    .trim()
    .min(2, 'Họ tên dài từ 2 đến 100 ký tự.')
    .max(100, 'Họ tên dài từ 2 đến 100 ký tự.'),
  phone: z
    .string({ error: 'Nhập số điện thoại.' })
    .refine((v) => normalizePhone(v) !== null, 'Số điện thoại không hợp lệ.'),
  email: z
    .string({ error: 'Email không hợp lệ.' })
    .trim()
    .max(254, 'Email dài tối đa 254 ký tự.')
    .refine((v) => v === '' || z.email().safeParse(v).success, 'Email không hợp lệ.')
    .optional()
    .transform((v) => (v === '' ? undefined : v)),
  consent: z.literal(true, { error: 'Cần đồng ý xử lý dữ liệu cá nhân.' }),
};
const SCHEMAS = {
  consultation: z.object({
    ...base,
    message: optionalText(1000, 'Nội dung dài tối đa 1000 ký tự.'),
    carModelId: guid('Mẫu xe không hợp lệ.').optional(),
  }),
  'test-drive': z.object({
    ...base,
    message: optionalText(1000, 'Nội dung dài tối đa 1000 ký tự.'),
    carModelId: guid('Chọn mẫu xe.'),
    showroomId: guid('Chọn showroom.'),
    preferredAt: z
      .string({ error: 'Chọn thời điểm lái thử.' })
      .refine(isIsoWithOffset, 'Thời điểm phải theo ISO 8601 và có múi giờ.'),
  }),
  'showroom-contact': z.object({
    ...base,
    message: z
      .string({ error: 'Nhập nội dung.' })
      .trim()
      .min(10, 'Nội dung dài từ 10 đến 1000 ký tự.')
      .max(1000, 'Nội dung dài từ 10 đến 1000 ký tự.'),
    showroomId: guid('Chọn showroom.'),
  }),
} as const;
export interface CoreLeadBody {
  type: (typeof LEAD_KINDS)[LeadKind];
  fullName?: string;
  phone?: string;
  email?: string;
  message?: string;
  carModelId?: string;
  showroomId?: string;
  preferredAt?: string;
  consent: boolean;
  honeypot: boolean;
}
/** Honeypot `website` có giá trị (khác rỗng sau trim) → bot (Req 5.12). */
export function isHoneypot(body: unknown): boolean {
  const website = (body as { website?: unknown } | null)?.website;
  return typeof website === 'string' ? website.trim() !== '' : website != null && website !== false;
}
/**
 * Kiểm body theo loại; sai → 400 liệt kê MỌI trường sai (dạng ABP `validationErrors` để mapper trả `errors.{field}`).
 * Đúng → body gửi Core_API (chỉ các trường đã biết, đã trim).
 */
export function parseLead(kind: LeadKind, body: unknown): CoreLeadBody {
  const result = SCHEMAS[kind].safeParse(body ?? {});
  if (!result.success) {
    const byField = new Map<string, string>();
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? 'body');
      if (!byField.has(field)) byField.set(field, issue.message);
    }
    throw new BadRequestException({
      code: 'Validation',
      validationErrors: [...byField].map(([field, message]) => ({
        message,
        members: [field],
      })),
    });
  }
  return { type: LEAD_KINDS[kind], ...result.data, honeypot: false };
}
/**
 * Body cho request honeypot: KHÔNG validate ở BFF (không để lộ luật cho bot), chỉ giữ chuỗi/boolean của các trường đã biết.
 * Core_API lưu Spam nếu dữ liệu hợp lệ, không thì trả mã giả; phản hồi giống hệt request thật.
 */
export function honeypotBody(kind: LeadKind, body: unknown): CoreLeadBody {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const str = (k: string, max = 2000) =>
    typeof b[k] === 'string' ? (b[k] as string).slice(0, max) : undefined;
  const id = (k: string) => (z.guid().safeParse(b[k]).success ? (b[k] as string) : undefined);
  return {
    type: LEAD_KINDS[kind],
    fullName: str('fullName', 200),
    phone: str('phone', 50),
    email: str('email', 300),
    message: str('message'),
    carModelId: id('carModelId'),
    showroomId: id('showroomId'),
    preferredAt: isIsoWithOffset(b.preferredAt) ? b.preferredAt : undefined,
    consent: b.consent === true,
    honeypot: true,
  };
}
