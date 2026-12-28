import { describe, expect, it } from 'vitest';
import { isBotUserAgent } from './bot-user-agents.js';
import { EventFilterService, FilterContext } from './event-filter.service.js';

const VISITOR = '3a24dae8-7470-4f9b-868f-b851ada88e32';
const MODEL = '3a24dae8-7470-4f9b-868f-b851ada88e33';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const pageView = (over: Record<string, unknown> = {}) => ({
  type: 'page_view',
  visitorId: VISITOR,
  path: '/xe',
  referrerDomain: '',
  device: 'desktop',
  clientAt: '2026-12-28T10:00:00.000Z',
  ...over,
});
const detailView = (over: Record<string, unknown> = {}) =>
  pageView({
    type: 'car_detail_view',
    carModelId: MODEL,
    path: '/xe/toyota/camry',
    ...over,
  });

const human: FilterContext = { userAgent: CHROME, adminSession: false };
const filter = (body: unknown, context: FilterContext = human) =>
  new EventFilterService().filter(body, context);

/** Task 8.4 (Req 18.5, 18.6, 18.7): bộ lọc thuần của collector. */
describe('analytics EventFilterService', () => {
  it('event hợp lệ (page_view, car_detail_view) được giữ nguyên các trường đã chuẩn hóa', () => {
    const result = filter({ events: [pageView(), detailView()] });
    expect(result.dropped).toEqual({});
    expect(result.kept).toEqual([pageView(), detailView()]);
  });

  it('carModelId là GUID tuần tự của ABP (không theo version/variant RFC) vẫn hợp lệ', () => {
    for (const carModelId of [
      '3a25ccff-f381-ba39-acd5-48612d7f67d4',
      '3a24dae8-72be-4e9d-4c25-889a08a320c7',
    ]) {
      const result = filter({ events: [detailView({ carModelId })] });
      expect(result.dropped).toEqual({});
      expect(result.kept[0].carModelId).toBe(carModelId);
    }
  });
  it('path bị cắt ở query/fragment, domain về chữ thường', () => {
    const { kept } = filter({
      events: [
        pageView({
          path: '/xe?brand=toyota&q=0912345678#top',
          referrerDomain: 'Google.COM',
        }),
      ],
    });
    expect(kept[0].path).toBe('/xe');
    expect(kept[0].referrerDomain).toBe('google.com');
  });

  it.each([
    ['thiếu visitorId', { visitorId: undefined }],
    ['visitorId không phải UUID', { visitorId: 'abc' }],
    ['path không bắt đầu bằng /', { path: 'xe' }],
    ['path chứa ký tự điều khiển', { path: '/xe\n' }],
    ['path quá 512 ký tự', { path: `/${'a'.repeat(512)}` }],
    ['device lạ', { device: 'watch' }],
    ['clientAt không có offset', { clientAt: '2026-12-28T10:00:00' }],
    ['clientAt không phải ngày', { clientAt: 'hôm qua' }],
    ['referrerDomain là URL', { referrerDomain: 'https://google.com/x' }],
    [
      'car_detail_view thiếu carModelId',
      { type: 'car_detail_view', carModelId: undefined },
    ],
    ['carModelId không phải UUID', { carModelId: '1' }],
  ])('%s → invalid_schema', (_name, over) => {
    const result = filter({ events: [pageView(over)] });
    expect(result.kept).toEqual([]);
    expect(result.dropped).toEqual({ invalid_schema: 1 });
  });

  it.each([null, 'x', 1, [], {}])(
    'phần tử event %j không phải event → invalid_schema',
    (raw) => {
      expect(filter({ events: [raw] }).dropped).toEqual({ invalid_schema: 1 });
    },
  );

  it('type không phải chuỗi → invalid_schema; type chuỗi lạ → unsupported_type', () => {
    expect(
      filter({ events: [pageView({ type: 5 }), pageView({ type: undefined })] })
        .dropped,
    ).toEqual({ invalid_schema: 2 });
    expect(
      filter({
        events: [
          pageView({ type: 'click' }),
          pageView({ type: 'lead_submit' }),
        ],
      }).dropped,
    ).toEqual({ unsupported_type: 2 });
  });

  it('body không phải { events: [] } → một invalid_schema', () => {
    for (const body of [undefined, null, 'x', 5, [], {}, { events: 'x' }]) {
      expect(filter(body)).toEqual({
        kept: [],
        dropped: { invalid_schema: 1 },
      });
    }
  });

  it('batch rỗng → không giữ, không loại', () => {
    expect(filter({ events: [] })).toEqual({ kept: [], dropped: {} });
  });

  it('batch đúng 10 được xử lý; batch 11 bị loại cả lô, mỗi event một invalid_schema', () => {
    expect(
      filter({ events: Array.from({ length: 10 }, () => pageView()) }).kept,
    ).toHaveLength(10);
    const eleven = filter({
      events: Array.from({ length: 11 }, () => pageView()),
    });
    expect(eleven.kept).toEqual([]);
    expect(eleven.dropped).toEqual({ invalid_schema: 11 });
  });

  it('User-Agent bot → bot; thiếu/trống User-Agent cũng là bot', () => {
    const batch = { events: [pageView(), detailView()] };
    for (const userAgent of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'curl/8.4.0',
      '',
      undefined,
    ]) {
      const result = filter(batch, { userAgent, adminSession: false });
      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual({ bot: 2 });
    }
  });

  it('phiên admin → admin_session', () => {
    const result = filter(
      { events: [pageView()] },
      { userAgent: CHROME, adminSession: true },
    );
    expect(result).toEqual({ kept: [], dropped: { admin_session: 1 } });
  });

  it('event hỏng không bị tính là bot/admin (lý do định dạng đứng trước); bot đứng trước admin', () => {
    expect(
      filter(
        { events: [pageView({ device: 'x' })] },
        { userAgent: 'curl/8', adminSession: true },
      ).dropped,
    ).toEqual({ invalid_schema: 1 });
    expect(
      filter(
        { events: [pageView()] },
        { userAgent: 'curl/8', adminSession: true },
      ).dropped,
    ).toEqual({ bot: 1 });
  });

  it('event giữ lại chỉ có trường chuẩn: không ip, userAgent hay trường lạ client gửi', () => {
    const { kept } = filter({
      events: [
        pageView({
          ip: '203.0.113.9',
          userAgent: CHROME,
          ua: CHROME,
          email: 'a@b.vn',
          extra: { x: 1 },
        }),
      ],
    });
    expect(Object.keys(kept[0]).sort()).toEqual([
      'clientAt',
      'device',
      'path',
      'referrerDomain',
      'type',
      'visitorId',
    ]);
    const text = JSON.stringify(kept);
    expect(text).not.toContain('203.0.113.9');
    expect(text).not.toContain('Mozilla');
    expect(text).not.toContain('a@b.vn');
  });
});

describe('isBotUserAgent', () => {
  it.each([
    'Googlebot/2.1',
    'bingbot/2.0',
    'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/126.0',
    'python-requests/2.31',
    'Go-http-client/1.1',
    'Mozilla/5.0 (compatible; AhrefsBot/7.0)',
    'Lighthouse',
    'Slurp',
  ])('%s là bot', (ua) => expect(isBotUserAgent(ua)).toBe(true));

  it.each([
    CHROME,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
  ])('trình duyệt thật không phải bot: %s', (ua) =>
    expect(isBotUserAgent(ua)).toBe(false),
  );
});
