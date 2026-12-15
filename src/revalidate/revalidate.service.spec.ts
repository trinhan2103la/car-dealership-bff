import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCore } from '../../test/support/fake-core.js';
import { RevalidateService, REVALIDATE_SECRET_HEADER } from './revalidate.service.js';
import { tagsFor } from './revalidate.interceptor.js';

const SECRET = 'unit-test-secret-0123456789abcdef0123456789abcdef';

const serviceWith = (env: Record<string, string | undefined>) =>
  new RevalidateService(new ConfigService(env));

/** Public_Website giả: ghi lại request, trả theo `handler`. */
describe('RevalidateService', () => {
  const web = new FakeCore();
  let warn: { mock: { calls: unknown[][] }; mockRestore(): void };

  beforeAll(async () => {
    await web.start();
  });
  afterAll(async () => {
    await web.stop();
  });
  beforeEach(() => {
    web.requests.length = 0;
    web.handler = () => ({ status: 200, body: { revalidated: true } });
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
  });

  const logged = () => warn.mock.calls.map((c) => String(c[0])).join('\n');

  it('POST {PUBLIC_WEB_URL}/api/revalidate với đúng tag, secret trong header, body JSON', async () => {
    await serviceWith({
      PUBLIC_WEB_URL: `${web.url}/`,
      REVALIDATE_SECRET: SECRET,
    }).revalidate(['showrooms', 'home'], 'cid-1');

    expect(web.requests).toHaveLength(1);
    const [req] = web.requests;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/api/revalidate');
    expect(req.headers[REVALIDATE_SECRET_HEADER]).toBe(SECRET);
    expect(req.headers['x-correlation-id']).toBe('cid-1');
    expect(JSON.parse(req.body)).toEqual({ tags: ['showrooms', 'home'] });
    expect(warn).not.toHaveBeenCalled();
  });

  it('loại tag trùng', async () => {
    await serviceWith({ PUBLIC_WEB_URL: web.url, REVALIDATE_SECRET: SECRET }).revalidate(['home', 'home', 'cars:list']);

    expect(JSON.parse(web.requests[0].body)).toEqual({ tags: ['home', 'cars:list'] });
  });

  it.each([undefined, '', '   '])('PUBLIC_WEB_URL %j → không gọi gì', async (url) => {
    await serviceWith({ PUBLIC_WEB_URL: url, REVALIDATE_SECRET: SECRET }).revalidate(['home']);

    expect(web.requests).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('không có tag → không gọi gì', async () => {
    await serviceWith({ PUBLIC_WEB_URL: web.url, REVALIDATE_SECRET: SECRET }).revalidate([]);

    expect(web.requests).toHaveLength(0);
  });

  it('thiếu REVALIDATE_SECRET → không gọi, chỉ log tên biến', async () => {
    await serviceWith({ PUBLIC_WEB_URL: web.url }).revalidate(['home']);

    expect(web.requests).toHaveLength(0);
    expect(logged()).toContain('REVALIDATE_SECRET');
  });

  it('Public_Website trả 500 → không ném, chỉ log mã HTTP, log không chứa secret', async () => {
    web.handler = () => ({ status: 500, body: { error: 'boom' } });

    await expect(
      serviceWith({ PUBLIC_WEB_URL: web.url, REVALIDATE_SECRET: SECRET }).revalidate(['home']),
    ).resolves.toBeUndefined();

    expect(logged()).toContain('HTTP 500');
    expect(logged()).not.toContain(SECRET);
    expect(logged()).not.toContain(web.url);
  });

  it('Public_Website trả 401 (sai secret) → không ném', async () => {
    web.handler = () => ({ status: 401 });

    await expect(
      serviceWith({ PUBLIC_WEB_URL: web.url, REVALIDATE_SECRET: SECRET }).revalidate(['home']),
    ).resolves.toBeUndefined();
    expect(logged()).toContain('HTTP 401');
  });

  it('timeout ngắn → không ném, chỉ log loại lỗi (không host, không secret)', async () => {
    web.handler = () => ({ status: 200, body: {}, delayMs: 400 });
    const started = Date.now();

    await serviceWith({
      PUBLIC_WEB_URL: web.url,
      REVALIDATE_SECRET: SECRET,
      REVALIDATE_TIMEOUT_MS: '60',
    }).revalidate(['home']);

    expect(Date.now() - started).toBeLessThan(350);
    expect(logged()).toContain('timeout');
    expect(logged()).not.toContain(SECRET);
    expect(logged()).not.toContain(web.url);
  });

  it('không kết nối được → không ném, log "network", không lộ địa chỉ', async () => {
    await serviceWith({
      PUBLIC_WEB_URL: 'http://127.0.0.1:1',
      REVALIDATE_SECRET: SECRET,
    }).revalidate(['home']);

    expect(logged()).toContain('network');
    expect(logged()).not.toContain('127.0.0.1');
    expect(logged()).not.toContain(SECRET);
  });

  it('không theo redirect (không đẩy secret sang host khác)', async () => {
    web.handler = () => ({ status: 200 });
    const other = new FakeCore();
    await other.start();
    try {
      web.handler = () => ({ status: 200 });
      // Dựng redirect bằng máy chủ riêng: 302 → other
      const redirecting = new FakeCore();
      await redirecting.start();
      const { createServer } = await import('node:http');
      const server = createServer((_req, res) => {
        res.writeHead(302, { location: `${other.url}/api/revalidate` }).end();
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      const port = (server.address() as { port: number }).port;

      await serviceWith({
        PUBLIC_WEB_URL: `http://127.0.0.1:${port}`,
        REVALIDATE_SECRET: SECRET,
      }).revalidate(['home']);

      expect(other.requests).toHaveLength(0);
      server.close();
      await redirecting.stop();
    } finally {
      await other.stop();
    }
  });
});

describe('tagsFor', () => {
  it('showrooms → [showrooms]; settings → [settings, home]', () => {
    expect(tagsFor('showrooms', {})).toEqual(['showrooms']);
    expect(tagsFor('settings', {})).toEqual(['settings', 'home']);
  });

  it('catalog → cars:list, home; thêm car:{brandSlug}/{slug} khi phản hồi có đủ', () => {
    expect(tagsFor('catalog', {})).toEqual(['cars:list', 'home']);
    expect(tagsFor('catalog', undefined)).toEqual(['cars:list', 'home']);
    expect(tagsFor('catalog', { slug: 'vios' })).toEqual(['cars:list', 'home']);
    expect(tagsFor('catalog', { brandSlug: 'toyota', slug: 'vios' })).toEqual([
      'cars:list',
      'home',
      'car:toyota/vios',
    ]);
  });
});