import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCore, FakeReply, RecordedRequest } from './support/fake-core.js';
import {
  createTestApp,
  sessionHandler,
  SESSION_ID,
  USER_ID,
} from './support/app.js';

const DASHBOARD = '/api/admin/analytics/dashboard';
const CORE_DASHBOARD = '/api/analytics/dashboard';
const isCore = (req: RecordedRequest) => req.url.startsWith('/api/analytics');

/** Dashboard analytics của BFF → Core_API (task 8.22, Req 20.10-20.12, 20.14). */
describe('Admin analytics dashboard proxy (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;
  let coreReply: FakeReply;
  const tokens: Record<string, string> = {};

  const login = async (permissions: string[]) => {
    core.handler = sessionHandler({ permissions });
    const res = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: 'admin@example.com', password: 'correct-horse-battery' });
    return res.body.accessToken as string;
  };
  const coreCalls = () => core.requests.filter(isCore);

  beforeAll(async () => {
    await core.start();
    app = await createTestApp(core);
    tokens.viewer = await login(['Analytics.View']);
    tokens.leadsOnly = await login(['Leads.View', 'Leads.Manage']);
    tokens.noPermission = await login([]);
    const session = sessionHandler({ permissions: ['Analytics.View'] });
    core.handler = (req) => (isCore(req) ? coreReply : session(req));
  });
  afterAll(async () => {
    await app.close();
    await core.stop();
  });
  beforeEach(() => {
    core.requests.length = 0;
    coreReply = { status: 200, body: { totals: { visits: 40 } } };
  });

  it('không có token → 401, không gọi Core_API', async () => {
    const res = await request(app.getHttpServer()).get(DASHBOARD);
    expect(res.status).toBe(401);
    expect(core.requests).toHaveLength(0);
  });

  it.each([
    ['chỉ có Leads.*', 'leadsOnly'],
    ['không có Permission nào', 'noPermission'],
  ])(
    'thiếu Analytics.View (%s) → 403 không kèm dữ liệu, không gọi Core_API',
    async (_, key) => {
      const res = await request(app.getHttpServer())
        .get(DASHBOARD)
        .set('Authorization', `Bearer ${tokens[key]}`);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('visits');
      expect(coreCalls()).toHaveLength(0);
    },
  );

  it('có Analytics.View → chuyển tiếp GET /api/analytics/dashboard, giữ body, kèm sub/sid của admin', async () => {
    const res = await request(app.getHttpServer())
      .get(DASHBOARD)
      .set('Authorization', `Bearer ${tokens.viewer}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ totals: { visits: 40 } });
    const sent = coreCalls();
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe('GET');
    expect(sent[0].url.split('?')[0]).toBe(CORE_DASHBOARD);
    const token = String(sent[0].headers.authorization).replace(/^Bearer /, '');
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    );
    expect(claims.sub).toBe(USER_ID);
    expect(claims.sid).toBe(SESSION_ID);
  });

  it('chỉ chuyển tiếp các tham số query đã biết', async () => {
    await request(app.getHttpServer())
      .get(
        `${DASHBOARD}?from=2026-11-02&to=2026-12-01&granularity=Week&showroomId=s&carModelId=c&evil=1&page=2`,
      )
      .set('Authorization', `Bearer ${tokens.viewer}`);
    const url = new URL(coreCalls()[0].url, 'http://core');
    expect([...url.searchParams.keys()].sort()).toEqual([
      'carModelId',
      'from',
      'granularity',
      'showroomId',
      'to',
    ]);
    expect(url.searchParams.get('granularity')).toBe('Week');
    expect(url.searchParams.get('from')).toBe('2026-11-02');
  });

  it('không có query → Core nhận không tham số (Core tự đặt 30 ngày gần nhất)', async () => {
    await request(app.getHttpServer())
      .get(DASHBOARD)
      .set('Authorization', `Bearer ${tokens.viewer}`);
    expect(new URL(coreCalls()[0].url, 'http://core').search).toBe('');
  });

  describe('giữ nguyên lỗi của Core_API', () => {
    it('400 theo trường khi khoảng sai (> 366 ngày)', async () => {
      coreReply = {
        status: 400,
        body: {
          error: {
            code: null,
            message: 'Dữ liệu không hợp lệ.',
            validationErrors: [
              {
                message: 'Khoảng thời gian tối đa 366 ngày (gồm hai biên).',
                members: ['to'],
              },
            ],
          },
        },
      };
      const res = await request(app.getHttpServer())
        .get(`${DASHBOARD}?from=2025-01-01&to=2026-12-01`)
        .set('Authorization', `Bearer ${tokens.viewer}`);
      expect(res.status).toBe(400);
      expect(res.body.errors.to).toBeDefined();
    });

    it('400 khi Showroom nằm ngoài Showroom_Scope', async () => {
      coreReply = {
        status: 400,
        body: {
          error: {
            code: null,
            message: 'Dữ liệu không hợp lệ.',
            validationErrors: [
              {
                message: 'Showroom nằm ngoài phạm vi.',
                members: ['showroomId'],
              },
            ],
          },
        },
      };
      const res = await request(app.getHttpServer())
        .get(`${DASHBOARD}?showroomId=x`)
        .set('Authorization', `Bearer ${tokens.viewer}`);
      expect(res.status).toBe(400);
      expect(res.body.errors.showroomId).toBeDefined();
    });

    it('Core_API lỗi 503 → 503 ProblemDetails CoreUnavailable, không lộ host', async () => {
      coreReply = {
        status: 503,
        body: { error: { message: 'secret-host.internal exploded' } },
      };
      const res = await request(app.getHttpServer())
        .get(DASHBOARD)
        .set('Authorization', `Bearer ${tokens.viewer}`);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('CoreUnavailable');
      expect(JSON.stringify(res.body)).not.toContain('secret-host');
    });
  });

  it('Core_API không phản hồi trong thời hạn cấu hình → 504 CoreTimeout (portal hiện trạng thái lỗi, Req 20.14)', async () => {
    const slowCore = new FakeCore();
    await slowCore.start();
    const slowApp = await createTestApp(slowCore, {
      CORE_API_TIMEOUT_MS: '200',
    });
    try {
      slowCore.handler = sessionHandler({ permissions: ['Analytics.View'] });
      const loginRes = await request(slowApp.getHttpServer())
        .post('/api/admin/auth/login')
        .send({
          email: 'admin@example.com',
          password: 'correct-horse-battery',
        });
      const token = loginRes.body.accessToken as string;
      const session = sessionHandler({ permissions: ['Analytics.View'] });
      slowCore.handler = (req) =>
        isCore(req) ? { status: 200, body: {}, delayMs: 1500 } : session(req);
      const res = await request(slowApp.getHttpServer())
        .get(DASHBOARD)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(504);
      expect(res.body.code).toBe('CoreTimeout');
    } finally {
      await slowApp.close();
      await slowCore.stop();
    }
  });
});
