import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createTestApp } from './support/app.js';
import type { FakeCore } from './support/fake-core.js';

/**
 * Task 8.10 (Req 18.5-18.8, 23.2): integration test xuyên tầng BFF + Core_API + PostgreSQL THẬT.
 *
 * Khác `analytics-collector.e2e-spec.ts` (Core giả): ở đây `POST /api/public/events` của app Nest thật gọi Core_API thật
 * (Service_Credential ES256 + Edge key thật) và test đọc thẳng `ana_events`/`ana_drop_counters` bằng SQL.
 *
 * Cần stack đang chạy; không có thì cả file bị bỏ qua (để `pnpm test:e2e` thường vẫn xanh ở máy không có Docker):
 *   node scripts/gen-integration-env.mjs
 *   docker compose -p cdp-it -f ../car-dealership-core/deploy/docker-compose.yml --env-file .integration/compose.env up -d --build
 *   pnpm test:e2e analytics-integration
 * Đường dẫn cấu hình đổi được bằng biến `CORE_INTEGRATION_CONFIG` (mặc định `.integration/stack.json`).
 */
interface Stack {
  coreUrl: string;
  edgeKey: string;
  serviceJwtPrivateKeyPem: string;
  databaseUrl: string;
}

const configPath = resolve(
  process.env.CORE_INTEGRATION_CONFIG ?? '.integration/stack.json',
);
const stack: Stack | undefined = existsSync(configPath)
  ? (JSON.parse(readFileSync(configPath, 'utf8')) as Stack)
  : undefined;

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const BOT =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const ADMIN_COOKIE = `__Host-cdp_rt=${'A'.repeat(43)}`;
const CLIENT_IP_PREFIX = '198.51.100.';

const event = (over: Record<string, unknown> = {}) => ({
  type: 'page_view',
  visitorId: crypto.randomUUID(),
  path: '/xe',
  referrerDomain: 'google.com',
  device: 'desktop',
  clientAt: new Date().toISOString(),
  ...over,
});

describe.skipIf(!stack)(
  'Analytics collector xuyên tầng: BFF + Core_API + PostgreSQL (e2e)',
  () => {
    let db: pg.Client;
    let app: NestExpressApplication;
    let carModelId: string;
    let ipCounter = 0;

    const post = (body: unknown, headers: Record<string, string> = {}) =>
      request(app.getHttpServer())
        .post('/api/public/events')
        .set('User-Agent', CHROME)
        .set('X-Forwarded-For', `${CLIENT_IP_PREFIX}${(ipCounter += 1)}`)
        .set(headers)
        .send(body as object);

    const eventRows = async () =>
      (await db.query('select * from ana_events order by id')).rows as Record<
        string,
        unknown
      >[];

    const drops = async (): Promise<Record<string, number>> => {
      const { rows } = await db.query(
        'select reason, sum(count)::int as count from ana_drop_counters group by reason',
      );
      return Object.fromEntries(
        rows.map((r: { reason: string; count: number }) => [r.reason, r.count]),
      );
    };

    /** Core_API ghi bất đồng bộ sau khi BFF đã trả 202 nên phải chờ kết quả xuất hiện trong DB. */
    const eventually = (check: () => Promise<void>) =>
      vi.waitFor(check, { timeout: 15_000, interval: 200 });

    beforeAll(async () => {
      db = new pg.Client({ connectionString: stack!.databaseUrl });
      await db.connect();
      const { rows } = await db.query(
        'select id from cat_car_models order by id limit 1',
      );
      if (rows.length === 0)
        throw new Error('Stack chưa có CarModel demo (SEED_ENVIRONMENT=dev).');
      carModelId = rows[0].id as string;
    });

    afterAll(async () => {
      await db.end();
    });

    beforeEach(async () => {
      await db.query('truncate table ana_events, ana_drop_counters');
      // App mới mỗi test: bộ đếm rate limit và DropCounter nằm trong bộ nhớ của app.
      app = await createTestApp({} as FakeCore, {
        CORE_API_URL: stack!.coreUrl,
        EDGE_KEY: stack!.edgeKey,
        SERVICE_JWT_PRIVATE_KEY: stack!.serviceJwtPrivateKeyPem,
      });
      app.set('trust proxy', 1);
    });

    afterEach(async () => {
      await app.close();
    });

    it('event hợp lệ được lưu đúng trường; bảng không có cột IP/User-Agent và không dòng nào chứa IP hay UA', async () => {
      const visitorId = crypto.randomUUID();
      const res = await post({
        events: [
          event({ visitorId, path: '/xe?utm=1#top' }),
          event({
            type: 'car_detail_view',
            visitorId,
            path: '/xe/accent',
            carModelId,
            device: 'mobile',
            referrerDomain: '',
          }),
        ],
      });
      expect(res.status).toBe(202);

      await eventually(async () => expect(await eventRows()).toHaveLength(2));
      const rows = await eventRows();
      const view = rows.find((r) => r.type === 'page_view')!;
      const detail = rows.find((r) => r.type === 'car_detail_view')!;
      expect(view).toMatchObject({
        visitor_id: visitorId,
        path: '/xe',
        referrer_domain: 'google.com',
        device: 'desktop',
      });
      expect(detail).toMatchObject({
        car_model_id: carModelId,
        device: 'mobile',
        path: '/xe/accent',
      });
      expect(
        rows.every(
          (r) => r.received_at instanceof Date && r.client_at instanceof Date,
        ),
      ).toBe(true);
      expect(await drops()).toEqual({});

      const { rows: columns } = await db.query(
        "select column_name from information_schema.columns where table_name = 'ana_events'",
      );
      const names = columns.map((c: { column_name: string }) => c.column_name);
      expect(
        names.filter((n) =>
          /(^ip$|ip_address|user_?agent|^ua$|remote_addr|forwarded)/i.test(n),
        ),
      ).toEqual([]);
      const { rows: leaks } = await db.query(
        'select count(*)::int as n from ana_events where to_jsonb(ana_events)::text ~ $1',
        [`${CLIENT_IP_PREFIX.replaceAll('.', '\\.')}|Mozilla|Chrome`],
      );
      expect(leaks[0].n).toBe(0);
    });

    it('event thiếu trường → không lưu, invalid_schema tăng 1', async () => {
      const { visitorId: _omitted, ...missingVisitor } = event();
      const res = await post({ events: [missingVisitor] });
      expect(res.status).toBe(202);

      await eventually(async () =>
        expect(await drops()).toEqual({ invalid_schema: 1 }),
      );
      expect(await eventRows()).toHaveLength(0);
    });

    it('bot → không lưu, bot tăng 1', async () => {
      const res = await post({ events: [event()] }, { 'User-Agent': BOT });
      expect(res.status).toBe(202);

      await eventually(async () => expect(await drops()).toEqual({ bot: 1 }));
      expect(await eventRows()).toHaveLength(0);
    });

    it('phiên admin → không lưu, admin_session tăng 1', async () => {
      const res = await post({ events: [event()] }, { Cookie: ADMIN_COOKIE });
      expect(res.status).toBe(202);

      await eventually(async () =>
        expect(await drops()).toEqual({ admin_session: 1 }),
      );
      expect(await eventRows()).toHaveLength(0);
    });

    it('event thứ 61 của cùng visitor trong 60 giây → 60 event được lưu, rate_limited tăng 1', async () => {
      const visitorId = crypto.randomUUID();
      for (let i = 0; i < 7; i += 1) {
        const count = i < 6 ? 10 : 1;
        const res = await post({
          events: Array.from({ length: count }, () => event({ visitorId })),
        });
        expect(res.status).toBe(202);
      }

      await eventually(async () => {
        expect(await drops()).toEqual({ rate_limited: 1 });
        expect(await eventRows()).toHaveLength(60);
      });
    });

    it('client_at lệch quá 24 giờ so với giờ server → Core_API loại, clock_skew tăng đúng số event', async () => {
      const ago = (hours: number) =>
        new Date(Date.now() - hours * 3_600_000).toISOString();
      const ahead = (hours: number) =>
        new Date(Date.now() + hours * 3_600_000).toISOString();
      const res = await post({
        events: [
          event({ clientAt: ago(25) }),
          event({ clientAt: ahead(25) }),
          event({ clientAt: ago(23) }),
        ],
      });
      expect(res.status).toBe(202);

      await eventually(async () => {
        expect(await drops()).toEqual({ clock_skew: 2 });
        expect(await eventRows()).toHaveLength(1);
      });
    });

    it('CarModel không tồn tại → Core_API loại, unknown_car_model tăng 1, event hợp lệ cùng batch vẫn được lưu', async () => {
      const res = await post({
        events: [
          event({
            type: 'car_detail_view',
            path: '/xe/ma',
            carModelId: crypto.randomUUID(),
          }),
          event({ type: 'car_detail_view', path: '/xe/accent', carModelId }),
        ],
      });
      expect(res.status).toBe(202);

      await eventually(async () => {
        expect(await drops()).toEqual({ unknown_car_model: 1 });
        expect(await eventRows()).toHaveLength(1);
      });
      expect((await eventRows())[0].car_model_id).toBe(carModelId);
    });

    it('nhiều lý do trong một lô kết hợp: mỗi lý do tăng đúng số event bị loại', async () => {
      const { visitorId: _omitted, ...broken } = event();
      const res = await post({
        events: [broken, { ...event(), type: 'scroll' }, event()],
      });
      expect(res.status).toBe(202);

      await eventually(async () => {
        expect(await drops()).toEqual({
          invalid_schema: 1,
          unsupported_type: 1,
        });
        expect(await eventRows()).toHaveLength(1);
      });
    });
  },
);
