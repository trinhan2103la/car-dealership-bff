import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCore, FakeReply, RecordedRequest } from './support/fake-core.js';
import { createTestApp, sessionHandler, SESSION_ID, USER_ID } from './support/app.js';
const LEAD = '3a24dae8-7470-e39f-668f-b851ada88e32';
type Method = 'get' | 'post';
type Perm = 'Leads.View' | 'Leads.Manage';
/** Route Lead / lịch lái thử quản trị của BFF, route Core tương ứng và Permission yêu cầu (task 7.23). */
const ROUTES: { method: Method; bff: string; core: string; perm: Perm; body?: object }[] = [
  { method: 'get', bff: '/api/admin/leads', core: '/api/leads', perm: 'Leads.View' },
  { method: 'get', bff: `/api/admin/leads/${LEAD}`, core: `/api/leads/${LEAD}`, perm: 'Leads.View' },
  { method: 'post', bff: `/api/admin/leads/${LEAD}/transitions`, core: `/api/leads/${LEAD}/transitions`, perm: 'Leads.Manage', body: { to: 'Closed', reason: 'Đã mua xe', concurrencyStamp: 's1' } },
  { method: 'post', bff: `/api/admin/leads/${LEAD}/notes`, core: `/api/leads/${LEAD}/notes`, perm: 'Leads.Manage', body: { note: 'Gọi lại' } },
  { method: 'get', bff: '/api/admin/test-drives', core: '/api/leads/test-drives', perm: 'Leads.View' },
  { method: 'get', bff: `/api/admin/test-drives/${LEAD}`, core: `/api/leads/test-drives/${LEAD}`, perm: 'Leads.View' },
  {
    method: 'post',
    bff: `/api/admin/test-drives/${LEAD}/transitions`,
    core: `/api/leads/test-drives/${LEAD}/transitions`,
    perm: 'Leads.Manage',
    body: { to: 'Confirmed', confirmedSlotAt: '2026-12-02T12:00:00+07:00', concurrencyStamp: 's1' },
  },
];
const label = (r: (typeof ROUTES)[number]) => `${r.method.toUpperCase()} ${r.bff}`;
const isCore = (req: RecordedRequest) => req.url.startsWith('/api/leads');
describe('Admin leads / test drives proxy (e2e)', () => {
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
  const send = (r: (typeof ROUTES)[number], token?: string) => {
    let call = request(app.getHttpServer())[r.method](r.bff);
    if (token) call = call.set('Authorization', `Bearer ${token}`);
    return r.body ? call.send(r.body) : call;
  };
  const coreCalls = () => core.requests.filter(isCore);
  beforeAll(async () => {
    await core.start();
    app = await createTestApp(core);
    tokens.all = await login(['Leads.View', 'Leads.Manage']);
    tokens.viewer = await login(['Leads.View']);
    tokens.none = await login(['Analytics.View']);
    const session = sessionHandler({ permissions: ['Leads.View', 'Leads.Manage'] });
    core.handler = (req) => (isCore(req) ? coreReply : session(req));
  });
  afterAll(async () => {
    await app.close();
    await core.stop();
  });
  beforeEach(() => {
    core.requests.length = 0;
    coreReply = { status: 200, body: { ok: true } };
  });
  describe('không có token → 401, không gọi Core_API', () => {
    it.each(ROUTES.map((r) => [label(r), r] as const))('%s', async (_, route) => {
      const res = await send(route);
      expect(res.status).toBe(401);
      expect(core.requests).toHaveLength(0);
    });
  });
  describe('thiếu Permission → 403, không gọi Core_API', () => {
    it.each(ROUTES.map((r) => [label(r), r] as const))('%s (Viewer/Analytics)', async (_, route) => {
      const res = await send(route, tokens.none);
      expect(res.status).toBe(403);
      expect(coreCalls()).toHaveLength(0);
    });
    it.each(ROUTES.filter((r) => r.perm === 'Leads.Manage').map((r) => [label(r), r] as const))(
      '%s (chỉ Leads.View)',
      async (_, route) => {
        const res = await send(route, tokens.viewer);
        expect(res.status).toBe(403);
        expect(coreCalls()).toHaveLength(0);
      },
    );
  });
  describe('đủ quyền → chuyển tiếp đúng route Core, giữ body, kèm sub/sid', () => {
    it.each(ROUTES.map((r) => [label(r), r] as const))('%s', async (_, route) => {
      const res = await send(route, tokens.all);
      expect(res.status).toBe(200);
      const sent = coreCalls();
      expect(sent).toHaveLength(1);
      expect(sent[0].method).toBe(route.method.toUpperCase());
      expect(sent[0].url.split('?')[0]).toBe(route.core);
      if (route.body) expect(JSON.parse(sent[0].body)).toEqual(route.body);
      const token = String(sent[0].headers.authorization).replace(/^Bearer /, '');
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      expect(claims.sub).toBe(USER_ID);
      expect(claims.sid).toBe(SESSION_ID);
    });
  });
  it('chỉ chuyển tiếp query đã biết của danh sách Lead', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/leads?type=Consultation&status=New&showroomId=s&carModelId=c&from=2026-12-01T00:00:00Z&to=2026-12-31T23:59:59Z&isPossibleDuplicate=true&page=2&pageSize=50&evil=1')
      .set('Authorization', `Bearer ${tokens.all}`);
    const url = new URL(coreCalls()[0].url, 'http://core');
    expect([...url.searchParams.keys()].sort()).toEqual(
      ['carModelId', 'from', 'isPossibleDuplicate', 'page', 'pageSize', 'showroomId', 'status', 'to', 'type'],
    );
  });
  it('chỉ chuyển tiếp query đã biết của danh sách lịch lái thử', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/test-drives?status=Registered&showroomId=s&from=a&to=b&type=x&page=1&evil=1')
      .set('Authorization', `Bearer ${tokens.all}`);
    const url = new URL(coreCalls()[0].url, 'http://core');
    expect([...url.searchParams.keys()].sort()).toEqual(['from', 'page', 'showroomId', 'status', 'to']);
  });
  it('id không phải GUID → 400, không gọi Core_API', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/leads/not-a-guid').set('Authorization', `Bearer ${tokens.all}`);
    expect(res.status).toBe(400);
    expect(coreCalls()).toHaveLength(0);
  });
  describe('giữ nguyên lỗi của Core_API', () => {
    it('404 (ngoài Showroom_Scope giống không tồn tại)', async () => {
      coreReply = { status: 404, body: { error: { code: null, message: 'Không tìm thấy.' } } };
      const res = await request(app.getHttpServer()).get(`/api/admin/leads/${LEAD}`).set('Authorization', `Bearer ${tokens.all}`);
      expect(res.status).toBe(404);
    });
    it('409 lệch ConcurrencyStamp', async () => {
      coreReply = { status: 409, body: { error: { code: null, message: 'Dữ liệu đã bị thay đổi.' } } };
      const res = await request(app.getHttpServer())
        .post(`/api/admin/test-drives/${LEAD}/transitions`)
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ to: 'Confirmed', concurrencyStamp: 'old' });
      expect(res.status).toBe(409);
      expect(res.body.status).toBe(409);
    });
    it('422 chuyển trạng thái không hợp lệ giữ code', async () => {
      coreReply = {
        status: 422,
        body: { error: { code: 'Lead:InvalidTransition', message: 'Không thể chuyển từ Closed sang New.', data: { currentState: 'Closed' } } },
      };
      const res = await request(app.getHttpServer())
        .post(`/api/admin/leads/${LEAD}/transitions`)
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ to: 'New' });
      expect(res.status).toBe(422);
      expect(JSON.stringify(res.body)).toContain('Lead:InvalidTransition');
    });
    it('400 theo trường (lý do quá ngắn)', async () => {
      coreReply = { status: 400, body: { error: { code: null, message: 'Dữ liệu không hợp lệ.', validationErrors: [{ message: 'Lý do dài từ 5 đến 500 ký tự.', members: ['reason'] }] } } };
      const res = await request(app.getHttpServer())
        .post(`/api/admin/leads/${LEAD}/transitions`)
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ to: 'Closed', reason: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.errors.reason).toBeDefined();
    });
  });
});
