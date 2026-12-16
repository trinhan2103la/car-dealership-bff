import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCore, FakeReply, RecordedRequest } from './support/fake-core.js';
import { createTestApp, sessionHandler, SESSION_ID, USER_ID } from './support/app.js';

// GUID tuần tự kiểu ABP (nibble version/variant tùy ý, không phải UUID chuẩn RFC): mọi route có :id phải nhận.
const SHOWROOM = '3a24dae8-72be-4e9d-4c25-889a08a320c7';
const ADMIN_USER = '3a24dae8-7470-e39f-668f-b851ada88e32';
const REVALIDATE_SECRET = 'e2e-revalidate-secret-0123456789abcdef0123456789';

type Method = 'get' | 'post' | 'put';
type Perm = 'Showrooms.Manage' | 'Users.Manage' | 'Settings.Manage';

/** Mọi route quản trị Showroom/Settings/Scope của BFF (Ngày 109) với route Core tương ứng và Permission yêu cầu. */
const ROUTES: {
  method: Method;
  bff: string;
  core: string;
  perm: Perm;
  /** Route đọc Showroom: `Showrooms.Manage` HOẶC `Leads.View`. */
  anyOfLeadsView?: boolean;
  body?: object;
}[] = [
  { method: 'get', bff: '/api/admin/showrooms', core: '/api/showrooms', perm: 'Showrooms.Manage', anyOfLeadsView: true },
  { method: 'get', bff: `/api/admin/showrooms/${SHOWROOM}`, core: `/api/showrooms/${SHOWROOM}`, perm: 'Showrooms.Manage', anyOfLeadsView: true },
  { method: 'post', bff: '/api/admin/showrooms', core: '/api/showrooms', perm: 'Showrooms.Manage', body: { name: 'A' } },
  { method: 'put', bff: `/api/admin/showrooms/${SHOWROOM}`, core: `/api/showrooms/${SHOWROOM}`, perm: 'Showrooms.Manage', body: { name: 'A' } },
  { method: 'post', bff: `/api/admin/showrooms/${SHOWROOM}/status`, core: `/api/showrooms/${SHOWROOM}/status`, perm: 'Showrooms.Manage', body: { status: 'Inactive' } },
  { method: 'get', bff: `/api/admin/users/${ADMIN_USER}/showrooms`, core: `/api/app/admin-users/${ADMIN_USER}/showrooms`, perm: 'Users.Manage' },
  { method: 'put', bff: `/api/admin/users/${ADMIN_USER}/showrooms`, core: `/api/app/admin-users/${ADMIN_USER}/showrooms`, perm: 'Users.Manage', body: { showroomIds: [SHOWROOM] } },
  { method: 'get', bff: '/api/admin/settings', core: '/api/settings/site', perm: 'Settings.Manage' },
  { method: 'put', bff: '/api/admin/settings', core: '/api/settings/site', perm: 'Settings.Manage', body: { values: { homeTitle: 'T' } } },
];

const describeRoute = (r: (typeof ROUTES)[number]) => `${r.method.toUpperCase()} ${r.bff}`;

const isCore = (req: RecordedRequest) =>
  req.url.startsWith('/api/showrooms') ||
  req.url.startsWith('/api/settings/') ||
  req.url.startsWith('/api/app/admin-users');

function serviceClaims(req: RecordedRequest): Record<string, unknown> {
  const token = String(req.headers.authorization).replace(/^Bearer /, '');
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Admin showrooms / settings / scope proxy + public + revalidation (e2e)', () => {
  const core = new FakeCore();
  const web = new FakeCore();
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

  beforeAll(async () => {
    await core.start();
    await web.start();
    app = await createTestApp(core, {
      PUBLIC_WEB_URL: web.url,
      REVALIDATE_SECRET,
      REVALIDATE_TIMEOUT_MS: '500',
    });
    tokens.all = await login(['Showrooms.Manage', 'Users.Manage', 'Settings.Manage', 'Catalog.Edit']);
    tokens.leadsOnly = await login(['Leads.View']);
    tokens.catalogOnly = await login(['Catalog.Edit']);
    const session = sessionHandler({ permissions: ['Showrooms.Manage', 'Users.Manage', 'Settings.Manage', 'Catalog.Edit'] });
    core.handler = (req) => (isCore(req) || req.url.startsWith('/api/catalog/') ? coreReply : session(req));
  });

  afterAll(async () => {
    await app.close();
    await core.stop();
    await web.stop();
  });

  beforeEach(() => {
    core.requests.length = 0;
    web.requests.length = 0;
    web.handler = () => ({ status: 200, body: { revalidated: true } });
    coreReply = { status: 200, body: { ok: true } };
  });

  const coreCalls = () => core.requests.filter(isCore);

  describe('không có token → 401, không gọi Core_API', () => {
    it.each(ROUTES.map((r) => [describeRoute(r), r] as const))('%s', async (_, route) => {
      const res = await send(route);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('Unauthenticated');
      expect(core.requests).toHaveLength(0);
    });
  });

  describe('thiếu Permission → 403, không gọi Core_API', () => {
    it.each(ROUTES.map((r) => [describeRoute(r), r] as const))('%s (chỉ có Catalog.Edit)', async (_, route) => {
      const res = await send(route, tokens.catalogOnly);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('Forbidden');
      expect(coreCalls()).toHaveLength(0);
    });
  });

  describe('Leads.View đọc được Showroom nhưng không ghi, không đụng Settings/Scope', () => {
    const reads = ROUTES.filter((r) => r.anyOfLeadsView);
    const others = ROUTES.filter((r) => !r.anyOfLeadsView);

    it.each(reads.map((r) => [describeRoute(r), r] as const))('đọc %s → 200', async (_, route) => {
      const res = await send(route, tokens.leadsOnly);
      expect(res.status).toBe(200);
      expect(coreCalls()).toHaveLength(1);
    });

    it.each(others.map((r) => [describeRoute(r), r] as const))('%s → 403', async (_, route) => {
      const res = await send(route, tokens.leadsOnly);
      expect(res.status).toBe(403);
      expect(coreCalls()).toHaveLength(0);
    });
  });

  describe('đủ quyền → chuyển tiếp đúng route Core, giữ status, kèm sub/sid', () => {
    it.each(ROUTES.map((r) => [describeRoute(r), r] as const))('%s', async (_, route) => {
      const res = await send(route, tokens.all);
      expect(res.status).toBe(200);
      const sent = coreCalls();
      expect(sent).toHaveLength(1);
      expect(sent[0].method).toBe(route.method.toUpperCase());
      expect(sent[0].url.split('?')[0]).toBe(route.core);
      if (route.body) expect(JSON.parse(sent[0].body)).toEqual(route.body);
      const claims = serviceClaims(sent[0]);
      expect(claims.sub).toBe(USER_ID);
      expect(claims.sid).toBe(SESSION_ID);
    });
  });

  it('chỉ chuyển tiếp query đã biết của danh sách Showroom', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/showrooms?keyword=cau&status=Active&province=Ha%20Noi&page=2&pageSize=5&evil=1')
      .set('Authorization', `Bearer ${tokens.all}`);

    const url = new URL(coreCalls()[0].url, 'http://core');
    expect(url.searchParams.get('keyword')).toBe('cau');
    expect(url.searchParams.get('status')).toBe('Active');
    expect(url.searchParams.get('province')).toBe('Ha Noi');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('pageSize')).toBe('5');
    expect(url.searchParams.has('evil')).toBe(false);
  });

  it('id không phải GUID → 400, không gọi Core_API', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/admin/showrooms/not-a-guid')
      .set('Authorization', `Bearer ${tokens.all}`);

    expect(res.status).toBe(400);
    expect(coreCalls()).toHaveLength(0);
  });

  describe('giữ nguyên lỗi của Core_API', () => {
    const post = () =>
      request(app.getHttpServer())
        .post('/api/admin/showrooms')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'A' });

    it('409 Showroom:Duplicate {field: "name"}', async () => {
      coreReply = {
        status: 409,
        body: { error: { code: 'Showroom:Duplicate', message: "Giá trị của 'name' đã tồn tại.", data: { field: 'name' } } },
      };
      const res = await post();
      expect(res.status).toBe(409);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body.code).toBe('Showroom:Duplicate');
      expect(res.body.field).toBe('name');
    });

    it('400 lỗi giờ mở cửa theo từng ngày → errors["openingHours.tuesday"]', async () => {
      coreReply = {
        status: 400,
        body: {
          error: {
            code: 'Validation',
            message: 'Dữ liệu không hợp lệ',
            validationErrors: [
              { message: 'Giờ mở cửa phải trước giờ đóng cửa.', members: ['openingHours.tuesday'] },
              { message: 'Thiếu giờ mở cửa của ngày này.', members: ['openingHours.sunday'] },
              { message: 'Số điện thoại không hợp lệ (0/84/+84 và 9 chữ số).', members: ['phone'] },
            ],
          },
        },
      };
      const res = await post();
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.errors).sort()).toEqual(['openingHours.sunday', 'openingHours.tuesday', 'phone']);
    });

    it('422 Showroom:HasUpcomingTestDrives → upcomingTestDriveCount', async () => {
      coreReply = {
        status: 422,
        body: {
          error: {
            code: 'Showroom:HasUpcomingTestDrives',
            message: 'Showroom còn 3 lịch lái thử sắp tới cần xử lý trước khi chuyển sang Inactive.',
            data: { upcomingTestDriveCount: 3 },
          },
        },
      };
      const res = await request(app.getHttpServer())
        .post(`/api/admin/showrooms/${SHOWROOM}/status`)
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ status: 'Inactive' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('Showroom:HasUpcomingTestDrives');
      expect(res.body.upcomingTestDriveCount).toBe(3);
    });

    it('422 Showroom:ScopeUserNotSalesStaff giữ code', async () => {
      coreReply = {
        status: 422,
        body: { error: { code: 'Showroom:ScopeUserNotSalesStaff', message: 'Chỉ nhân viên có Role SalesStaff mới được gán Showroom.' } },
      };
      const res = await request(app.getHttpServer())
        .put(`/api/admin/users/${ADMIN_USER}/showrooms`)
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ showroomIds: [SHOWROOM] });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('Showroom:ScopeUserNotSalesStaff');
    });

    it('400 khóa ngoài schema của Settings → errors.theme', async () => {
      coreReply = {
        status: 400,
        body: { error: { code: 'Validation', validationErrors: [{ message: 'Khóa không thuộc schema Website_Setting.', members: ['theme'] }] } },
      };
      const res = await request(app.getHttpServer())
        .put('/api/admin/settings')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ values: { theme: 'dark' } });
      expect(res.status).toBe(400);
      expect(res.body.errors.theme).toBeDefined();
    });

    it('lỗi Core_API không lộ host/stack ra ngoài', async () => {
      coreReply = { status: 500, body: { error: { message: 'at Foo.Bar in C:\\src\\x.cs:line 3' } } };
      const res = await post();
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/\.cs|C:\\|at Foo/);
    });
  });

  describe('endpoint công khai (ẩn danh)', () => {
    it('GET /api/public/settings: không cần token, bỏ khóa không công khai kể cả null, không kèm sub/sid', async () => {
      coreReply = {
        status: 200,
        body: { homeTitle: 'Đại lý', hotline: '+84912345678', banners: [], socialLinks: [], contactEmail: 'leak@example.com', logo: null },
      };
      const res = await request(app.getHttpServer()).get('/api/public/settings');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ homeTitle: 'Đại lý', hotline: '+84912345678', banners: [], socialLinks: [] });
      expect(JSON.stringify(res.body)).not.toContain('contactEmail');
      expect(JSON.stringify(res.body)).not.toContain('leak@example.com');
      const sent = coreCalls();
      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe('/api/settings/site/public');
      expect(serviceClaims(sent[0]).sub).toBeUndefined();
    });

    it('GET /api/public/showrooms: chuyển province, chỉ gọi route công khai của Core', async () => {
      coreReply = { status: 200, body: [{ id: SHOWROOM, name: 'A' }] };
      const res = await request(app.getHttpServer()).get('/api/public/showrooms?province=H%C3%A0%20N%E1%BB%99i&evil=1');

      expect(res.status).toBe(200);
      expect(res.body).toEqual([{ id: SHOWROOM, name: 'A' }]);
      const url = new URL(coreCalls()[0].url, 'http://core');
      expect(url.pathname).toBe('/api/showrooms/public');
      expect(url.searchParams.get('province')).toBe('Hà Nội');
      expect(url.searchParams.has('evil')).toBe(false);
    });

  });

  describe('catalog công khai (ẩn danh)', () => {
    const catalogCalls = () => core.requests.filter((r) => r.url.startsWith('/api/catalog/public'));

    it.each([
      ['/api/public/home-cars', '/api/catalog/public/home-cars'],
      ['/api/public/brands', '/api/catalog/public/brands'],
    ])('GET %s: không cần token, chỉ gọi route công khai của Core, không kèm sub/sid', async (bff, upstream) => {
      coreReply = { status: 200, body: [{ id: SHOWROOM, name: 'A' }] };
      const res = await request(app.getHttpServer()).get(bff);
      expect(res.status).toBe(200);
      expect(res.body).toEqual([{ id: SHOWROOM, name: 'A' }]);
      const sent = catalogCalls();
      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe(upstream);
      expect(serviceClaims(sent[0]).sub).toBeUndefined();
    });

    it('GET /api/public/cars: chỉ chuyển các khóa đã biết sang tên tham số của Core_API', async () => {
      coreReply = { status: 200, body: { items: [], totalItems: 0, totalPages: 0, page: 1, pageSize: 12 } };
      const res = await request(app.getHttpServer()).get(
        '/api/public/cars?q=vios&brand=toyota&brand=honda&seats=5&seats=7&minPrice=500000000&sort=price_asc&page=2&evil=1',
      );
      expect(res.status).toBe(200);
      const url = new URL(catalogCalls()[0].url, 'http://core');
      expect(url.pathname).toBe('/api/catalog/public/car-models');
      expect(url.searchParams.get('Q')).toBe('vios');
      expect(url.searchParams.getAll('Brand')).toEqual(['toyota', 'honda']);
      expect(url.searchParams.getAll('Seats')).toEqual(['5', '7']);
      expect(url.searchParams.get('MinPrice')).toBe('500000000');
      expect(url.searchParams.get('Sort')).toBe('price_asc');
      expect(url.searchParams.get('Page')).toBe('2');
      expect(url.searchParams.has('evil')).toBe(false);
    });

    it('GET /api/public/cars: tham số sai định dạng → 400 ProblemDetails theo từng tham số, không gọi Core_API', async () => {
      const res = await request(app.getHttpServer()).get('/api/public/cars?page=abc&pageSize=1.5');
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.errors).sort()).toEqual(['page', 'pageSize']);
      expect(JSON.stringify(res.body)).not.toMatch(/stack|\.cs|at /);
      expect(catalogCalls()).toHaveLength(0);
    });

    it('GET /api/public/cars: Core_API từ chối pageSize=49 → 400 cùng định dạng lỗi theo tham số', async () => {
      coreReply = {
        status: 400,
        body: { error: { code: 'Validation', validationErrors: [{ message: 'Kích thước trang phải từ 1 đến 48.', members: ['pageSize'] }] } },
      };
      const res = await request(app.getHttpServer()).get('/api/public/cars?pageSize=49');
      expect(res.status).toBe(400);
      expect(res.body.errors.pageSize).toHaveLength(1);
    });

    it('GET /api/public/cars/:brand/:model: chuyển query sang Core_API; trả nguyên { redirect } cho Slug cũ', async () => {
      coreReply = { status: 200, body: { redirect: '/xe/toyota/vios-moi' } };
      const res = await request(app.getHttpServer()).get('/api/public/cars/toyota/vios-cu');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ redirect: '/xe/toyota/vios-moi' });
      const url = new URL(catalogCalls()[0].url, 'http://core');
      expect(url.pathname).toBe('/api/catalog/public/car-models/by-slug');
      expect(url.searchParams.get('brandSlug')).toBe('toyota');
      expect(url.searchParams.get('modelSlug')).toBe('vios-cu');
    });

    it('GET /api/public/cars/:brand/:model: Slug sai định dạng → 404 mà không gọi Core_API', async () => {
      const res = await request(app.getHttpServer()).get('/api/public/cars/To%20yota/..%2Fx');
      expect(res.status).toBe(404);
      expect(catalogCalls()).toHaveLength(0);
    });

    it('GET /api/public/cars/:brand/:model: Core_API 404 → 404', async () => {
      coreReply = { status: 404, body: { error: { message: 'Not found' } } };
      const res = await request(app.getHttpServer()).get('/api/public/cars/toyota/khong-co');
      expect(res.status).toBe(404);
    });

    it('GET /api/public/sitemap: chuyển tiếp route công khai của Core_API', async () => {
      coreReply = { status: 200, body: [{ path: '/xe/toyota/vios', lastModified: '2026-12-01T00:00:00Z' }] };
      const res = await request(app.getHttpServer()).get('/api/public/sitemap');
      expect(res.status).toBe(200);
      expect(catalogCalls()[0].url).toBe('/api/catalog/public/sitemap');
    });
    it('Core_API lỗi 500 không lộ host/stack ra ngoài', async () => {
      coreReply = { status: 500, body: { error: { message: 'at Foo.Bar in C:\\src\\x.cs:line 3' } } };
      const res = await request(app.getHttpServer()).get('/api/public/home-cars');
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/\.cs|C:\\|at Foo/);
    });
  });
  describe('on-demand revalidation (ADR-010)', () => {
    const revalidations = () => web.requests.filter((r) => r.url === '/api/revalidate');

    it('tạo Showroom thành công → POST /api/revalidate {tags:[showrooms]} kèm secret; admin nhận 200 ngay', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/admin/showrooms')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'A' });

      expect(res.status).toBe(200);
      await vi.waitFor(() => expect(revalidations()).toHaveLength(1));
      const sent = revalidations()[0];
      expect(sent.method).toBe('POST');
      expect(JSON.parse(sent.body)).toEqual({ tags: ['showrooms'] });
      expect(sent.headers['x-revalidate-secret']).toBe(REVALIDATE_SECRET);
    });

    it('lưu Settings → tags [settings, home]', async () => {
      await request(app.getHttpServer())
        .put('/api/admin/settings')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ values: { homeTitle: 'T' } });

      await vi.waitFor(() => expect(revalidations()).toHaveLength(1));
      expect(JSON.parse(revalidations()[0].body)).toEqual({ tags: ['settings', 'home'] });
    });

    it('mutation catalog (Brand) → tags [cars:list, home]', async () => {
      await request(app.getHttpServer())
        .post('/api/admin/brands')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'Toyota', slug: 'toyota' });

      await vi.waitFor(() => expect(revalidations()).toHaveLength(1));
      expect(JSON.parse(revalidations()[0].body)).toEqual({ tags: ['cars:list', 'home'] });
    });

    it('Core_API trả lỗi → KHÔNG revalidate (không làm mới bằng dữ liệu cũ)', async () => {
      coreReply = { status: 409, body: { error: { code: 'Showroom:Duplicate', data: { field: 'name' } } } };

      const res = await request(app.getHttpServer())
        .post('/api/admin/showrooms')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'A' });

      expect(res.status).toBe(409);
      await new Promise((r) => setTimeout(r, 150));
      expect(revalidations()).toHaveLength(0);
    });

    it('request đọc (GET) không revalidate', async () => {
      await request(app.getHttpServer()).get('/api/admin/showrooms').set('Authorization', `Bearer ${tokens.all}`);
      await request(app.getHttpServer()).get('/api/admin/settings').set('Authorization', `Bearer ${tokens.all}`);

      await new Promise((r) => setTimeout(r, 150));
      expect(revalidations()).toHaveLength(0);
    });

    it('Public_Website trả 500 → phản hồi mutation không đổi', async () => {
      web.handler = () => ({ status: 500, body: { error: 'down' } });

      const res = await request(app.getHttpServer())
        .post('/api/admin/showrooms')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'A' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
      await vi.waitFor(() => expect(revalidations()).toHaveLength(1));
    });

    it('Public_Website timeout → phản hồi mutation không chờ và không đổi', async () => {
      web.handler = () => ({ status: 200, body: {}, delayMs: 2000 });
      const started = Date.now();

      const res = await request(app.getHttpServer())
        .post('/api/admin/showrooms')
        .set('Authorization', `Bearer ${tokens.all}`)
        .send({ name: 'A' });

      expect(res.status).toBe(200);
      expect(Date.now() - started).toBeLessThan(1500);
    });
  });
});

describe('revalidation tắt khi PUBLIC_WEB_URL trống (P3: Public_Website chưa có)', () => {
  const core = new FakeCore();
  const web = new FakeCore();
  let app: NestExpressApplication;

  beforeAll(async () => {
    await core.start();
    await web.start();
    app = await createTestApp(core, { PUBLIC_WEB_URL: '', REVALIDATE_SECRET });
    core.handler = sessionHandler({ permissions: ['Showrooms.Manage'] });
  });

  afterAll(async () => {
    await app.close();
    await core.stop();
    await web.stop();
  });

  it('mutation thành công, không gọi Public_Website nào', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: 'admin@example.com', password: 'correct-horse-battery' });
    const session = sessionHandler({ permissions: ['Showrooms.Manage'] });
    core.handler = (req) => (req.url.startsWith('/api/showrooms') ? { status: 200, body: { ok: true } } : session(req));

    const res = await request(app.getHttpServer())
      .post('/api/admin/showrooms')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ name: 'A' });

    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect(web.requests).toHaveLength(0);
  });
});
describe('Core_API không khả dụng (endpoint công khai)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;

  beforeAll(async () => {
    await core.start();
    // Cổng 1: không ai lắng nghe → lỗi kết nối.
    app = await createTestApp(core, { CORE_API_URL: 'http://127.0.0.1:1' });
  });

  afterAll(async () => {
    await app.close();
    await core.stop();
  });

  it('GET /api/public/settings → 503 CoreUnavailable, không lộ host', async () => {
    const res = await request(app.getHttpServer()).get('/api/public/settings');

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('CoreUnavailable');
    expect(JSON.stringify(res.body)).not.toContain('127.0.0.1');
  });
});