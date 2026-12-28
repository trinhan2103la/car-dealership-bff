import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EventFilterService } from './event-filter.service.js';

/**
 * Property 23: Bộ lọc Analytics_Event ở BFF.
 * Validates: Requirements 18.5, 18.6, 18.7.
 *
 * Với event sinh ngẫu nhiên (thiếu trường, loại lạ, UA bot, có phiên admin, lệch giờ), event được chuyển tiếp khi và chỉ khi
 * qua mọi bộ lọc; event chuyển tiếp không chứa IP thô hay User-Agent; mỗi event bị loại tăng đúng một bộ đếm.
 * Lệch giờ > 24 h KHÔNG phải việc của BFF (Core_API loại `clock_skew`, task 8.9) nên ở đây event lệch giờ vẫn được giữ.
 */
const BOT_AGENTS = [
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/126.0.0.0 Safari/537.36',
  'curl/8.4.0',
  'python-requests/2.31.0',
  'Go-http-client/1.1',
  'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
  'Mozilla/5.0 (compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)',
  '',
];
const HUMAN_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
];

type Label = 'valid' | 'invalid_schema' | 'unsupported_type';
interface Sample {
  raw: unknown;
  label: Label;
  /** Giá trị `path` mong đợi sau khi cắt query/fragment (chỉ với event hợp lệ). */
  path?: string;
}

const visitorId = fc.uuid({ version: 4 });
const segment = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
const basePath = fc
  .array(segment, { maxLength: 4 })
  .map((s) => `/${s.join('/')}`);
const suffix = fc.constantFrom(
  '',
  '?q=0912345678',
  '?a=1#top',
  '#section',
  '?x=y&z=w',
);
// Lệch giờ tới ±3 ngày: BFF không loại theo giờ.
const clientAt = fc
  .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2028, 0, 1) })
  .map((ms) => new Date(ms).toISOString());
const referrer = fc.oneof(
  fc.constant(''),
  fc.constantFrom(
    'google.com',
    'facebook.com',
    'zalo.me',
    'Bing.COM',
    'sub.example.vn',
  ),
);
const device = fc.constantFrom('mobile', 'tablet', 'desktop');

const validEvent = fc
  .record({
    kind: fc.constantFrom('page_view', 'car_detail_view'),
    visitorId,
    base: basePath,
    suffix,
    carModelId: fc.option(visitorId, { nil: undefined }),
    referrerDomain: referrer,
    device,
    clientAt,
    extra: fc.constantFrom(
      {},
      { ip: '203.0.113.77' },
      { userAgent: 'SECRET-UA/9.9' },
      { email: 'a@b.vn', ua: 'SECRET-UA/9.9' },
    ),
  })
  .map(({ kind, base, suffix: s, carModelId, extra, ...rest }): Sample => {
    const detail = kind === 'car_detail_view';
    const model = detail
      ? (carModelId ?? '3a24dae8-7470-4f9b-868f-b851ada88e33')
      : carModelId;
    const raw: Record<string, unknown> = {
      type: kind,
      path: `${base}${s}`,
      ...rest,
      ...extra,
    };
    if (model !== undefined) raw.carModelId = model;
    return { raw, label: 'valid', path: base };
  });

const baseRaw = {
  type: 'page_view',
  visitorId: '3a24dae8-7470-4f9b-868f-b851ada88e32',
  path: '/xe',
  referrerDomain: '',
  device: 'desktop',
  clientAt: '2026-12-28T10:00:00.000Z',
};
const invalidEvent: fc.Arbitrary<Sample> = fc.oneof(
  fc
    .constantFrom(
      'type',
      'visitorId',
      'path',
      'referrerDomain',
      'device',
      'clientAt',
    )
    .map((field) => {
      const raw: Record<string, unknown> = { ...baseRaw };
      delete raw[field];
      return { raw, label: 'invalid_schema' as Label };
    }),
  fc
    .constantFrom<
      Record<string, unknown>
    >({ visitorId: 'not-a-uuid' }, { visitorId: 123 }, { path: 'xe' }, { path: `/${'a'.repeat(600)}` }, { path: '/xe\u0000' }, { device: 'watch' }, { clientAt: '2026-12-28T10:00:00' }, { clientAt: 'hôm qua' }, { referrerDomain: 'https://google.com/path' }, { referrerDomain: 'a b' }, { type: 'car_detail_view' }, { type: 'car_detail_view', carModelId: 'x' }, { type: 7 }, { type: null }, { type: ['page_view'] })
    .map(
      (over): Sample => ({
        raw: { ...baseRaw, ...over },
        label: 'invalid_schema',
      }),
    ),
  fc
    .constantFrom(
      'click',
      'lead_submit',
      'PAGE_VIEW',
      'page-view',
      '',
      ' page_view',
      'scroll',
    )
    .map(
      (type): Sample => ({
        raw: { ...baseRaw, type },
        label: 'unsupported_type',
      }),
    ),
  fc
    .constantFrom<unknown>(null, 5, 'x', [], [1], true)
    .map((raw): Sample => ({ raw, label: 'invalid_schema' })),
);

const sample: fc.Arbitrary<Sample> = fc.oneof(
  { weight: 3, arbitrary: validEvent },
  { weight: 2, arbitrary: invalidEvent },
);
const context = fc.record({
  userAgent: fc.oneof(
    fc.constantFrom(...BOT_AGENTS),
    fc.constantFrom(...HUMAN_AGENTS),
    fc.constant(undefined),
  ),
  adminSession: fc.boolean(),
});
const isBot = (ua: string | undefined) =>
  ua === undefined || BOT_AGENTS.includes(ua);

/** Hàm tham chiếu viết đơn giản, độc lập với cài đặt. */
function reference(
  samples: Sample[],
  ctx: { userAgent: string | undefined; adminSession: boolean },
) {
  const dropped: Record<string, number> = {};
  let kept = 0;
  for (const s of samples) {
    const reason =
      s.label !== 'valid'
        ? s.label
        : isBot(ctx.userAgent)
          ? 'bot'
          : ctx.adminSession
            ? 'admin_session'
            : undefined;
    if (reason) dropped[reason] = (dropped[reason] ?? 0) + 1;
    else kept += 1;
  }
  return { kept, dropped };
}

describe('Property 23: bộ lọc Analytics_Event ở BFF', () => {
  const service = new EventFilterService();

  it('giữ khi và chỉ khi qua mọi bộ lọc; mỗi event loại tăng đúng một bộ đếm; event giữ không có IP/UA', () => {
    fc.assert(
      fc.property(
        fc.array(sample, { maxLength: 10 }),
        context,
        (samples, ctx) => {
          const result = service.filter(
            { events: samples.map((s) => s.raw) },
            ctx,
          );
          const expected = reference(samples, ctx);

          expect(result.kept).toHaveLength(expected.kept);
          expect(result.dropped).toEqual(expected.dropped);
          const droppedTotal = Object.values(result.dropped).reduce(
            (a, b) => a + (b ?? 0),
            0,
          );
          expect(result.kept.length + droppedTotal).toBe(samples.length);

          const forwarded = JSON.stringify(result.kept);
          for (const secret of [
            '203.0.113.77',
            'SECRET-UA',
            'Mozilla',
            'a@b.vn',
          ])
            expect(forwarded).not.toContain(secret);
          const keptValid = samples.filter((s) => s.label === 'valid');
          const keptSamples = expected.kept === 0 ? [] : keptValid;
          result.kept.forEach((event, index) => {
            expect(
              Object.keys(event).every((k) =>
                [
                  'type',
                  'visitorId',
                  'path',
                  'carModelId',
                  'referrerDomain',
                  'device',
                  'clientAt',
                ].includes(k),
              ),
            ).toBe(true);
            expect(event.path).toBe(keptSamples[index].path);
            expect(event.path).not.toMatch(/[?#]/);
          });
        },
      ),
      { numRuns: 500 },
    );
  });

  it('batch quá 10 event bị loại cả lô, mỗi event đúng một invalid_schema', () => {
    fc.assert(
      fc.property(
        fc.array(sample, { minLength: 11, maxLength: 30 }),
        context,
        (samples, ctx) => {
          const result = service.filter(
            { events: samples.map((s) => s.raw) },
            ctx,
          );
          expect(result.kept).toEqual([]);
          expect(result.dropped).toEqual({ invalid_schema: samples.length });
        },
      ),
      { numRuns: 100 },
    );
  });
});
