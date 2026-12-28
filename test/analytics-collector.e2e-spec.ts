import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { RT_1, createTestApp } from './support/app.js';
import { FakeCore } from './support/fake-core.js';

const VISITOR = '3a24dae8-7470-4f9b-868f-b851ada88e32';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const event = (over: Record<string, unknown> = {}) => ({
  type: 'page_view',
  visitorId: VISITOR,
  path: '/xe',
  referrerDomain: '',
  device: 'desktop',
  clientAt: '2026-12-28T10:00:00.000Z',
  ...over,
});

/** Task 8.4, 8.5 (Req 18.5-18.8): `POST /api/public/events` trả 202 và chuyển tiếp batch đã lọc sang Core_API. */
describe('Analytics collector (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;
  let ip = 0;
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post('/api/public/events')
      .set('User-Agent', CHROME)
      .set('X-Forwarded-For', `198.51.100.${ip}`)
      .set(headers)
      .send(body as object);
  const forwarded = () =>
    core.requests
      .filter((r) => r.url === '/api/analytics/events')
      .map((r) => ({
        ...r,
        json: JSON.parse(r.body) as {
          events: unknown[];
          dropped: Record<string, number>;
        },
      }));
  const settle = () =>
    vi.waitFor(() => expect(forwarded().length).toBeGreaterThan(0));

  beforeAll(async () => {
    await core.start();
    app = await createTestApp(core);
    app.set('trust proxy', 1);
  });
  afterAll(async () => {
    await app.close();
    await core.stop();
  });
  beforeEach(() => {
    ip += 1;
    core.requests.length = 0;
    core.handler = () => ({ status: 202 });
  });

  it('event hợp lệ → 202 không body, Core_API nhận batch bằng Service_Credential không kèm admin, không có IP/User-Agent', async () => {
    const res = await post({
      events: [event({ ip: '203.0.113.9', userAgent: CHROME })],
    });
    expect(res.status).toBe(202);
    expect(res.text).toBe('');
    expect(res.headers['cache-control']).toBe('no-store');
    await settle();
    const [sent] = forwarded();
    expect(sent.method).toBe('POST');
    expect(sent.json.events).toEqual([event()]);
    expect(sent.json.dropped).toEqual({});
    expect(sent.body).not.toContain('203.0.113.9');
    expect(sent.body).not.toContain('Mozilla');
    expect(sent.body).not.toContain(`198.51.100.${ip}`);
    const token = String(sent.headers.authorization).replace(/^Bearer /, '');
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    );
    expect(claims.sub).toBeUndefined();
  });

  it('luôn 202 dù event sai, lạ, bot hay batch 11: không lộ lý do loại; số đếm đi kèm batch kế tiếp', async () => {
    expect((await post({ events: [event({ visitorId: 'x' })] })).status).toBe(
      202,
    );
    expect((await post({ events: [event({ type: 'click' })] })).status).toBe(
      202,
    );
    expect(
      (await post({ events: [event()] }, { 'User-Agent': 'Googlebot/2.1' }))
        .status,
    ).toBe(202);
    expect(
      (await post({ events: Array.from({ length: 11 }, () => event()) }))
        .status,
    ).toBe(202);
    expect((await post('khong-phai-object')).status).toBe(202);
    // Mỗi lần gọi Core_API xóa số đếm cũ, nên tổng các lần gửi = tổng event bị loại.
    await vi.waitFor(() => {
      const sum: Record<string, number> = {};
      for (const call of forwarded())
        for (const [k, n] of Object.entries(call.json.dropped))
          sum[k] = (sum[k] ?? 0) + n;
      expect(sum).toEqual({ invalid_schema: 13, unsupported_type: 1, bot: 1 });
    });
  });

  it('cookie phiên admin → loại admin_session, không chuyển event', async () => {
    const before = forwarded().length;
    const res = await post(
      {
        events: [event({ visitorId: '3a24dae8-7470-4f9b-868f-b851ada88e40' })],
      },
      { Cookie: `__Host-cdp_rt=${RT_1}` },
    );
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(forwarded().length).toBeGreaterThan(before));
    const last = forwarded().at(-1)!;
    expect(last.json.events).toEqual([]);
    expect(last.json.dropped.admin_session).toBe(1);
  });

  it('cookie sai dạng không phải phiên admin → event được giữ', async () => {
    const res = await post(
      {
        events: [event({ visitorId: '3a24dae8-7470-4f9b-868f-b851ada88e41' })],
      },
      { Cookie: '__Host-cdp_rt=khong-hop-le' },
    );
    expect(res.status).toBe(202);
    await vi.waitFor(() =>
      expect(forwarded().some((c) => c.json.events.length === 1)).toBe(true),
    );
  });

  it('Core_API 500 → vẫn 202 cho client; số đếm giữ lại và gửi ở batch sau', async () => {
    core.handler = () => ({ status: 500 });
    expect((await post({ events: [event({ type: 'click' })] })).status).toBe(
      202,
    );
    await vi.waitFor(() => expect(forwarded().length).toBe(1));
    expect(forwarded()[0].json.dropped).toEqual({ unsupported_type: 1 });
    core.handler = () => ({ status: 202 });
    expect(
      (
        await post({
          events: [
            event({ visitorId: '3a24dae8-7470-4f9b-868f-b851ada88e42' }),
          ],
        })
      ).status,
    ).toBe(202);
    await vi.waitFor(() => expect(forwarded().length).toBe(2));
    expect(forwarded()[1].json.dropped).toEqual({ unsupported_type: 1 });
    expect(forwarded()[1].json.events).toHaveLength(1);
  });

  it('request thứ 61 của một visitor trong 60 s → rate_limited, 60 event đầu được chuyển tiếp', async () => {
    const visitor = '3a24dae8-7470-4f9b-868f-b851ada88e50';
    for (let batch = 0; batch < 7; batch += 1) {
      const events = Array.from({ length: batch === 6 ? 5 : 10 }, () =>
        event({ visitorId: visitor }),
      );
      expect((await post({ events })).status).toBe(202);
    }
    await vi.waitFor(() => {
      const kept = forwarded().reduce((n, c) => n + c.json.events.length, 0);
      const limited = forwarded().reduce(
        (n, c) => n + (c.json.dropped.rate_limited ?? 0),
        0,
      );
      expect(kept).toBe(60);
      expect(limited).toBe(5);
    });
  });
});
