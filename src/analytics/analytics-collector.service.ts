import { Injectable, Logger } from '@nestjs/common';
import { CoreApiClient } from '../core-api/core-api.client.js';
import { AnalyticsEvent } from './analytics-event.js';
import { DropCounter, DropCounts } from './drop-counter.js';
import { EventFilterService, FilterContext } from './event-filter.service.js';
import { EventRateLimiter } from './event-rate-limiter.js';

/** Timeout gọi Core_API cho riêng endpoint này (Req 18.8), ngắn hơn mặc định 10 s. */
export const ANALYTICS_CORE_TIMEOUT_MS = 5000;

export interface CollectContext extends FilterContext {
  /** IP của request (chỉ làm khóa rate limit trong bộ nhớ, KHÔNG chuyển tiếp). */
  ip: string | undefined;
  correlationId: string;
}

interface CoreAnalyticsBody {
  events: AnalyticsEvent[];
  dropped: DropCounts;
}

/** Hợp đồng `POST /api/analytics/events` của Core_API (task 8.9); chưa có trong OpenAPI đã đồng bộ nên gọi qua kiểu hẹp. */
type AnalyticsPost = {
  POST(
    path: '/api/analytics/events',
    init: { body: CoreAnalyticsBody },
  ): Promise<{ response: Response }>;
};

/**
 * Analytics_Collector phía BFF: lọc ({@link EventFilterService}) → rate limit ({@link EventRateLimiter}) → gửi batch đã lọc
 * kèm `dropped` sang Core_API bằng Service_Credential scope `bff`. Event chuyển tiếp chỉ có các trường đã chuẩn hóa, không
 * IP, không User-Agent. Không bao giờ ném lỗi và không log nội dung event.
 */
@Injectable()
export class AnalyticsCollectorService {
  private readonly logger = new Logger(AnalyticsCollectorService.name);
  readonly limiter = new EventRateLimiter();
  readonly drops = new DropCounter();
  /** Cho test thay đồng hồ. */
  now: () => number = () => Date.now();

  constructor(
    private readonly filters: EventFilterService,
    private readonly core: CoreApiClient,
  ) {}

  /**
   * Lọc và rate limit đồng bộ, rồi gửi sang Core_API. Promise trả về hoàn tất khi lời gọi Core_API xong (controller không
   * chờ); không bao giờ reject.
   */
  collect(body: unknown, context: CollectContext): Promise<void> {
    try {
      const { kept, dropped } = this.filters.filter(body, context);
      this.drops.addAll(dropped);
      const events = this.applyRateLimit(kept, context.ip);
      return this.forward(events, context.correlationId);
    } catch {
      this.logger.warn('Analytics collector lỗi nội bộ, bỏ qua batch.');
      return Promise.resolve();
    }
  }

  private applyRateLimit(
    events: AnalyticsEvent[],
    ip: string | undefined,
  ): AnalyticsEvent[] {
    const now = this.now();
    const accepted: AnalyticsEvent[] = [];
    for (const event of events) {
      const keys = [`v:${event.visitorId}`];
      if (ip) keys.push(`i:${ip}`);
      if (this.limiter.tryAccept(keys, now)) accepted.push(event);
      else this.drops.add('rate_limited');
    }
    return accepted;
  }

  private async forward(
    events: AnalyticsEvent[],
    correlationId: string,
  ): Promise<void> {
    const dropped = this.drops.drain();
    if (events.length === 0 && Object.keys(dropped).length === 0) return;
    try {
      const client = this.core.for({
        correlationId,
        timeoutMs: ANALYTICS_CORE_TIMEOUT_MS,
      }) as unknown as AnalyticsPost;
      const { response } = await client.POST('/api/analytics/events', {
        body: { events, dropped },
      });
      if (!response.ok) {
        this.drops.restore(dropped);
        this.logger.warn(`Core_API từ chối batch analytics (${response.status}).`);
      }
    } catch {
      this.drops.restore(dropped);
      this.logger.warn('Không gửi được batch analytics sang Core_API.');
    }
  }
}
