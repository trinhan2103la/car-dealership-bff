import { Injectable } from '@nestjs/common';
import {
  AnalyticsEvent,
  DropReason,
  MAX_BATCH_EVENTS,
  parseEvent,
  readBatch,
} from './analytics-event.js';
import { isBotUserAgent } from './bot-user-agents.js';

export type DropTally = Partial<Record<DropReason, number>>;

/** Thông tin cấp request để lọc: không bao giờ được chuyển tiếp. */
export interface FilterContext {
  userAgent: string | undefined;
  /** Request mang cookie phiên admin hợp lệ. */
  adminSession: boolean;
}

export interface FilterResult {
  kept: AnalyticsEvent[];
  /** Mỗi event bị loại tăng đúng một bộ đếm. */
  dropped: DropTally;
}

const add = (tally: DropTally, reason: DropReason, n = 1) => {
  tally[reason] = (tally[reason] ?? 0) + n;
};

/**
 * Bộ lọc thuần (không I/O) cho batch Analytics_Event ở BFF (Req 18.5, 18.6, 18.7). Thứ tự quyết định lý do loại:
 * 1. Body không phải `{events: []}` → 1 × `invalid_schema`; batch quá {@link MAX_BATCH_EVENTS} event → mỗi event 1 × `invalid_schema`.
 * 2. Từng event: sai định dạng → `invalid_schema`; `type` lạ → `unsupported_type`.
 * 3. Request của bot → `bot`; request mang phiên admin → `admin_session`.
 * Rate limit nằm ở {@link EventRateLimiter}, chạy sau bộ lọc này để bot/event hỏng không tiêu hao hạn mức.
 */
@Injectable()
export class EventFilterService {
  filter(body: unknown, context: FilterContext): FilterResult {
    const dropped: DropTally = {};
    const batch = readBatch(body);
    if (batch === null) {
      add(dropped, 'invalid_schema');
      return { kept: [], dropped };
    }
    if (batch.length > MAX_BATCH_EVENTS) {
      add(dropped, 'invalid_schema', batch.length);
      return { kept: [], dropped };
    }
    const bot = isBotUserAgent(context.userAgent);
    const kept: AnalyticsEvent[] = [];
    for (const raw of batch) {
      const parsed = parseEvent(raw);
      if (!parsed.ok) add(dropped, parsed.reason);
      else if (bot) add(dropped, 'bot');
      else if (context.adminSession) add(dropped, 'admin_session');
      else kept.push(parsed.event);
    }
    return { kept, dropped };
  }
}
