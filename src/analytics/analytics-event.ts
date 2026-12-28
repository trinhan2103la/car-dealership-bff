import { z } from 'zod';

/** Lý do BFF loại một Analytics_Event (khớp `ana_drop_counters.reason` của Core_API, Req 18.7). */
export const DROP_REASONS = [
  'invalid_schema',
  'unsupported_type',
  'bot',
  'admin_session',
  'rate_limited',
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

/** Số event tối đa trong một batch (Req 18.5). Batch lớn hơn bị loại cả lô. */
export const MAX_BATCH_EVENTS = 10;

export const EVENT_TYPES = ['page_view', 'car_detail_view'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const DEVICES = ['mobile', 'tablet', 'desktop'] as const;

/** Event đã kiểm và chuẩn hóa: đây là tất cả những gì được chuyển tiếp sang Core_API (không IP, không User-Agent). */
export interface AnalyticsEvent {
  type: EventType;
  visitorId: string;
  path: string;
  carModelId?: string;
  referrerDomain: string;
  device: (typeof DEVICES)[number];
  clientAt: string;
}

const HOSTNAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Hình dạng một event theo payload của Tracker (camelCase, `clientAt` ISO 8601 có offset). Trường lạ (ví dụ client cố gửi
 * `ip`, `userAgent`) bị bỏ vì zod mặc định loại trường không khai báo. `path` bị cắt ở `?`/`#` (không bao giờ giữ query).
 */
const eventShape = z.object({
  type: z.enum(EVENT_TYPES),
  visitorId: z.uuid(),
  path: z
    .string()
    .max(512)
    .refine((v) => v.startsWith('/') && !CONTROL_CHARS.test(v))
    .transform((v) => v.split(/[?#]/, 1)[0]),
  // `z.guid()` thay `z.uuid()`: GUID tuần tự của ABP (id CarModel) không theo nibble version/variant của RFC 9562 nên
  // `z.uuid()` loại nhầm. Phát hiện bởi integration test xuyên tầng với id CarModel thật (task 8.10).
  carModelId: z.guid().optional(),
  referrerDomain: z
    .string()
    .max(253)
    .transform((v) => v.toLowerCase())
    .refine((v) => v === '' || HOSTNAME.test(v)),
  device: z.enum(DEVICES),
  clientAt: z.iso.datetime({ offset: true }),
});

export type ParsedEvent =
  | { ok: true; event: AnalyticsEvent }
  | { ok: false; reason: 'invalid_schema' | 'unsupported_type' };

/**
 * Kiểm một event thô: không phải object hoặc `type` không phải chuỗi → `invalid_schema`; `type` là chuỗi nhưng không thuộc
 * {@link EVENT_TYPES} → `unsupported_type`; còn lại sai định dạng → `invalid_schema`. `car_detail_view` bắt buộc có `carModelId`.
 */
export function parseEvent(raw: unknown): ParsedEvent {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_schema' };
  }
  const type = (raw as Record<string, unknown>).type;
  if (typeof type !== 'string') return { ok: false, reason: 'invalid_schema' };
  if (!(EVENT_TYPES as readonly string[]).includes(type)) {
    return { ok: false, reason: 'unsupported_type' };
  }
  const parsed = eventShape.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_schema' };
  const data = parsed.data;
  if (data.type === 'car_detail_view' && !data.carModelId) {
    return { ok: false, reason: 'invalid_schema' };
  }
  const event: AnalyticsEvent = {
    type: data.type,
    visitorId: data.visitorId,
    path: data.path,
    referrerDomain: data.referrerDomain,
    device: data.device,
    clientAt: data.clientAt,
  };
  if (data.carModelId) event.carModelId = data.carModelId;
  return { ok: true, event };
}

/** Lấy danh sách event thô từ body; `null` nếu body không phải `{ events: [...] }`. */
export function readBatch(body: unknown): unknown[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const events = (body as Record<string, unknown>).events;
  return Array.isArray(events) ? events : null;
}
