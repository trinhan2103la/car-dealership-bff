import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCore, FakeReply, RecordedRequest } from './support/fake-core.js';
import { createTestApp, sessionHandler, SESSION_ID, USER_ID } from './support/app.js';

const USER = '3a24dae8-7470-e39f-668f-b851ada88e32';
type Method = 'get' | 'post' | 'put';
type Perm = 'Users.Manage' | 'AuditLog.View';

/** Route quản trị user / ma trận Role / Audit_Log của BFF với route Core tương ứng và Permission yêu cầu. */
const ROUTES: { method: Method; bff: string; core: string; perm: Perm; body?: object }[] = [
  { method: 'get', bff: '/api/admin/users', core: '/api/app/admin-users', perm: 'Users.Manage' },
  { method: 'get', bff: `/api/admin/users/${USER}`, core: `/api/app/admin-users/${USER}`, perm: 'Users.Manage' },
  { method: 'post', bff: '/api/admin/users', core: '/api/app/admin-users', perm: 'Users.Manage', body: { email: 'a@b.c', password: 'x', roles: ['Viewer'] } },
  { method: 'put', bff: `/api/admin/users/${USER}`, core: `/api/app/admin-users/${USER}`, perm: 'Users.Manage', body: { email: 'a@b.c' } },
  { method: 'put', bff: `/api/admin/users/${USER}/roles`, core: `/api/app/admin-users/${USER}/roles`, perm: 'Users.Manage', body: { roles: ['Viewer'] } },
  { method: 'post', bff: `/api/admin/users/${USER}/deactivate`, core: `/api/app/admin-users/${USER}/deactivate`, perm: 'Users.Manage' },
  { method: 'post', bff: `/api/admin/users/${USER}/activate`, core: `/api/app/admin-users/${USER}/activate`, perm: 'Users.Manage' },
  { method: 'get', bff: '/api/admin/roles/matrix', core: '/api/app/roles/matrix', perm: 'Users.Manage' },
  { method: 'get', bff: '/api/admin/audit-logs', core: '/api/app/audit-entries', perm: 'AuditLog.View' },
];
const label = (r: (typeof ROUTES)[number]) => `${r.method.toUpperCase()} ${r.bff}`;
const isCore = (req: RecordedRequest) =>
  req.url.startsWith('/api/app/admin-users') ||
  req.url.startsWith('/api/app/roles') ||
  req.url.startsWith('/api/app/audit-entries');

describe('Admin users / roles matrix / audit proxy (e2e)', () => {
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
    tokens.all = await login(['Users.Manage', 'AuditLog.View']);
    tokens.usersOnly = await login(['Users.Manage']);
    tokens.auditOnly = await login(['AuditLog.View']);
    tokens.none = await login(['Catalog.Edit']);
    const session = sessionHandler({ permissions: ['Users.Manage', 'AuditLog.View'] });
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
    it.each(ROUTES.map((r) => [label(r), r] as const))('%s (không có quyền nào liên quan)', async (_, route) => {
      const res = await send(route, tokens.none);
      expect(res.status).toBe(403);
      expect(coreCalls()).toHaveLength(0);
    });
    it.each(ROUTES.map((r) => [label(r), r] as const))('%s (chỉ có quyền còn lại)', async (_, route) => {
      const token = route.perm === 'Users.Manage' ? tokens.auditOnly : tokens.usersOnly;
      const res = await send(route, token);
      expect(res.status).toBe(403);
      expect(coreCalls()).toHaveLength(0);
    });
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

  it('chỉ chuyển tiếp query đã biết của danh sách user', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/users?keyword=ab&isActive=true&role=Viewer&page=2&pageSize=5&evil=1')
      .set('Authorization', `Bearer ${tokens.all}`);
    const url = new URL(coreCalls()[0].url, 'http://core');
    expect(Object.fromEntries(url.searchParams)).toEqual({ keyword: 'ab', isActive: 'true', role: 'Viewer', page: '2', pageSize: '5' });
  });

  it('chỉ chuyển tiếp query đã biết của Audit_Log (lọc AND, hai biên thời gian)', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/audit-logs?actorId=u&entityType=Brand&entityId=1&action=Update&from=2026-01-01T00:00:00Z&to=2026-02-01T00:00:00Z&page=1&pageSize=100&evil=1')
      .set('Authorization', `Bearer ${tokens.all}`);
    const url = new URL(coreCalls()[0].url, 'http://core');
    expect([...url.searchParams.keys()].sort()).toEqual(['action', 'actorId', 'entityId', 'entityType', 'from', 'page', 'pageSize', 'to']);
  });

  it('id không phải GUID → 400, không gọi Core_API', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/users/not-a-guid').set('Authorization', `Bearer ${tokens.all}`);
    expect(res.status).toBe(400);
    expect(coreCalls()).toHaveLength(0);
  });

  it('không có route sửa/xóa Audit_Log', async () => {
    for (const method of ['put', 'post', 'delete', 'patch'] as const) {
      const res = await request(app.getHttpServer())[method]('/api/admin/audit-logs').set('Authorization', `Bearer ${tokens.all}`);
      expect(res.status).toBe(404);
    }
  });

  describe('giữ nguyên lỗi của Core_API', () => {
    it('422 SuperAdmin cuối cùng', async () => {
      coreReply = { status: 422, body: { error: { code: 'Identity:LastSuperAdmin', message: 'Không thể thực hiện: hệ thống phải còn ít nhất một SuperAdmin đang hoạt động.' } } };
      const res = await request(app.getHttpServer()).post(`/api/admin/users/${USER}/deactivate`).set('Authorization', `Bearer ${tokens.all}`);
      expect(res.status).toBe(422);
      expect(res.body.status).toBe(422);
    });
    it('409 trùng email giữ field', async () => {
      coreReply = { status: 409, body: { error: { code: 'Identity:DuplicateEmail', message: 'Email đã được dùng.', data: { field: 'email' } } } };
      const res = await request(app.getHttpServer()).post('/api/admin/users').set('Authorization', `Bearer ${tokens.all}`).send({ email: 'a@b.c' });
      expect(res.status).toBe(409);
      expect(res.body.field).toBe('email');
    });
  });
});