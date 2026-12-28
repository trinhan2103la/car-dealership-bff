import { describe, expect, it } from 'vitest';
import { AnalyticsCollectorService, ANALYTICS_CORE_TIMEOUT_MS } from './analytics-collector.service.js';
import { DropCounter } from './drop-counter.js';
import { EventFilterService } from './event-filter.service.js';
import { EventRateLimiter } from './event-rate-limiter.js';

const VISITOR = '3a24dae8-7470-4f9b-868f-b851ada88e32';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
const event = (visitorId = VISITOR) => ({
  type: 'page_view',
  visitorId,
  path: '/xe',
  referrerDomain: '',
  device: 'desktop',
  clientAt: '2026-12-28T10:00:00.000Z',
});

/** Task 8.5 (Req 18.7, 18.8): cửa sổ trượt 60 event / 60 s và bộ đếm dropped. */
describe('EventRateLimiter', () => {
  it('giữ 60 event đầu trong 60 s, event thứ 61 bị loại', () => {
    const limiter = new EventRateLimiter();
    const results = Array.from({ length: 61 }, (_, i) => limiter.tryAccept(['v:a'], 1000 + i * 100));
    expect(results.slice(0, 60).every(Boolean)).toBe(true);
    expect(results[60]).toBe(false);
  });

  it('event ở đúng giây thứ 61 (kể từ event giữ đầu tiên) được giữ lại', () => {
    const limiter = new EventRateLimiter();
    for (let i = 0; i < 60; i += 1) expect(limiter.tryAccept(['v:a'], 0)).toBe(true);
    expect(limiter.tryAccept(['v:a'], 59_999)).toBe(false);
    expect(limiter.tryAccept(['v:a'], 60_000)).toBe(true);
  });

  it('event bị loại không được ghi vào cửa sổ (không kéo dài thời gian bị chặn)', () => {
    const limiter = new EventRateLimiter(2, 1000);
    expect(limiter.tryAccept(['k'], 0)).toBe(true);
    expect(limiter.tryAccept(['k'], 500)).toBe(true);
    expect(limiter.tryAccept(['k'], 900)).toBe(false);
    // Event giữ đầu tiên (t=0) hết hạn ở t=1000; event bị loại ở t=900 không cản.
    expect(limiter.tryAccept(['k'], 1000)).toBe(true);
  });

  it('theo từng khóa: visitor khác không bị ảnh hưởng; IP chung chặn mọi visitor của IP đó', () => {
    const limiter = new EventRateLimiter(2, 1000);
    expect(limiter.tryAccept(['v:a', 'i:1'], 0)).toBe(true);
    expect(limiter.tryAccept(['v:a', 'i:1'], 1)).toBe(true);
    expect(limiter.tryAccept(['v:a', 'i:2'], 2)).toBe(false);
    expect(limiter.tryAccept(['v:b', 'i:2'], 3)).toBe(true);
    expect(limiter.tryAccept(['v:c', 'i:1'], 4)).toBe(false);
  });

  it('event bị chặn bởi một khóa không tiêu hao hạn mức của khóa kia', () => {
    const limiter = new EventRateLimiter(1, 1000);
    expect(limiter.tryAccept(['v:a'], 0)).toBe(true);
    expect(limiter.tryAccept(['v:a', 'i:1'], 1)).toBe(false);
    expect(limiter.tryAccept(['v:b', 'i:1'], 2)).toBe(true);
  });
});

describe('DropCounter', () => {
  it('cộng dồn theo reason, drain lấy hết và về 0', () => {
    const counter = new DropCounter();
    counter.add('bot');
    counter.add('bot', 2);
    counter.add('rate_limited', 3);
    expect(counter.drain()).toEqual({ bot: 3, rate_limited: 3 });
    expect(counter.drain()).toEqual({});
  });

  it('restore cộng trả lại, không mất số đếm phát sinh trong lúc gửi', () => {
    const counter = new DropCounter();
    counter.add('bot', 2);
    const sent = counter.drain();
    counter.add('bot');
    counter.restore(sent);
    expect(counter.snapshot()).toEqual({ bot: 3 });
  });
});

describe('AnalyticsCollectorService', () => {
  const setup = (respond: () => Promise<{ response: { ok: boolean; status: number } }>) => {
    const calls: { context: Record<string, unknown>; path: string; body: { events: unknown[]; dropped: Record<string, number> } }[] = [];
    const core = {
      for: (context: Record<string, unknown>) => ({
        POST: (path: string, init: { body: { events: unknown[]; dropped: Record<string, number> } }) => {
          calls.push({ context, path, body: init.body });
          return respond();
        },
      }),
    };
    const service = new AnalyticsCollectorService(new EventFilterService(), core as never);
    return { service, calls };
  };
  const ok = () => Promise.resolve({ response: { ok: true, status: 202 } });
  const context = { userAgent: CHROME, adminSession: false, ip: '203.0.113.1', correlationId: 'c1' };

  it('gọi Core_API với timeout 5 s, đường /api/analytics/events', async () => {
    const { service, calls } = setup(ok);
    await service.collect({ events: [event()] }, context);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/api/analytics/events');
    expect(calls[0].context.timeoutMs).toBe(ANALYTICS_CORE_TIMEOUT_MS);
    expect(ANALYTICS_CORE_TIMEOUT_MS).toBe(5000);
    expect(calls[0].body).toEqual({ events: [event()], dropped: {} });
  });

  it('không gọi Core_API khi không có event giữ và không có số đếm', async () => {
    const { service, calls } = setup(ok);
    await service.collect({ events: [] }, context);
    expect(calls).toHaveLength(0);
  });

  it('batch chỉ có dropped: events rỗng; Core_API 2xx → bộ đếm được xóa', async () => {
    const { service, calls } = setup(ok);
    await service.collect({ events: [{ type: 'click' }] }, context);
    expect(calls[0].body).toEqual({ events: [], dropped: { unsupported_type: 1 } });
    expect(service.drops.snapshot()).toEqual({});
    await service.collect({ events: [] }, context);
    expect(calls).toHaveLength(1);
  });

  it('Core_API 500 hoặc lỗi mạng → bộ đếm giữ nguyên và gửi lại ở batch sau', async () => {
    let mode: 'fail' | 'throw' | 'ok' = 'fail';
    const { service, calls } = setup(() => {
      if (mode === 'throw') return Promise.reject(new Error('network'));
      return Promise.resolve({ response: { ok: mode === 'ok', status: mode === 'ok' ? 202 : 500 } });
    });
    await service.collect({ events: [{ type: 'click' }] }, context);
    expect(service.drops.snapshot()).toEqual({ unsupported_type: 1 });
    mode = 'throw';
    await service.collect({ events: [{ type: 'tap' }] }, context);
    expect(service.drops.snapshot()).toEqual({ unsupported_type: 2 });
    mode = 'ok';
    await service.collect({ events: [event()] }, context);
    expect(calls.at(-1)!.body.dropped).toEqual({ unsupported_type: 2 });
    expect(service.drops.snapshot()).toEqual({});
  });

  it('event thứ 61 trong 60 s của một visitor → rate_limited; giây thứ 61 được giữ', async () => {
    const { service, calls } = setup(ok);
    let now = 1_000_000;
    service.now = () => now;
    for (let i = 0; i < 6; i += 1) {
      await service.collect({ events: Array.from({ length: 10 }, () => event()) }, { ...context, ip: undefined });
    }
    await service.collect({ events: [event()] }, { ...context, ip: undefined });
    const keptInWindow = calls.reduce((n, c) => n + c.body.events.length, 0);
    expect(keptInWindow).toBe(60);
    expect(calls.at(-1)!.body).toEqual({ events: [], dropped: { rate_limited: 1 } });
    now += 60_000;
    await service.collect({ events: [event()] }, { ...context, ip: undefined });
    expect(calls.at(-1)!.body).toEqual({ events: [event()], dropped: {} });
  });

  it('không bao giờ reject, kể cả khi bộ lọc ném lỗi', async () => {
    const { service } = setup(ok);
    (service as unknown as { filters: { filter: () => never } }).filters = {
      filter: () => {
        throw new Error('boom');
      },
    };
    await expect(service.collect({ events: [event()] }, context)).resolves.toBeUndefined();
  });
});
