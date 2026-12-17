import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PUBLIC_CACHE_CONTROL } from '../src/public/public-cache.interceptor.js';
import { FakeCore, FakeReply } from './support/fake-core.js';
import { createTestApp } from './support/app.js';

/**
 * `/api/public/*` mở cho trình duyệt qua rewrite của Public_Website: phản hồi thành công có Cache-Control công khai,
 * lỗi thì không; throttler `public` trả 429 khi vượt giới hạn và không ảnh hưởng đăng nhập.
 */
describe('Public endpoints: Cache-Control + throttle (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;
  let reply: FakeReply;

  beforeAll(async () => {
    await core.start();
    core.handler = () => reply;
    app = await createTestApp(core, { PUBLIC_RATE_LIMIT: '3' });
  });

  afterAll(async () => {
    await app.close();
    await core.stop();
  });

  beforeEach(() => {
    reply = { status: 200, body: [] };
  });

  it('200 → Cache-Control công khai; 404 → không có Cache-Control công khai', async () => {
    const ok = await request(app.getHttpServer()).get('/api/public/brands');
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toBe(PUBLIC_CACHE_CONTROL);

    reply = { status: 404, body: { error: { message: 'Not found' } } };
    const missing = await request(app.getHttpServer()).get('/api/public/cars/toyota/khong-co');
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control'] ?? '').not.toContain('public');
  });

  it('vượt PUBLIC_RATE_LIMIT → 429 kèm Retry-After; đăng nhập không bị throttler public chặn', async () => {
    // @nestjs/throttler đếm riêng theo từng route + IP: 3 lượt đầu qua, lượt thứ 4 bị chặn.
    for (let i = 0; i < 3; i++) {
      expect((await request(app.getHttpServer()).get('/api/public/showrooms')).status).toBe(200);
    }
    const blocked = await request(app.getHttpServer()).get('/api/public/showrooms');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.headers['cache-control'] ?? '').not.toContain('public');

    reply = { status: 401, body: { error: { code: 'Unauthenticated' } } };
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: 'admin@example.com', password: 'wrong-password-123' });
    expect(login.status).not.toBe(429);
  });
});