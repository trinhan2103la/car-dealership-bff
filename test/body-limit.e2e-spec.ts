import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JSON_BODY_LIMIT_BYTES } from '../src/common/http-defaults.js';
import { FakeCore } from './support/fake-core.js';
import { createTestApp } from './support/app.js';

/** Body JSON đúng `bytes` byte (ASCII, nên byte = ký tự). */
function jsonBodyOfSize(bytes: number): string {
  const prefix = '{"email":"a@example.com","password":"';
  const suffix = '"}';
  const padding = bytes - prefix.length - suffix.length;
  return prefix + 'x'.repeat(padding) + suffix;
}

describe('Giới hạn body JSON 1 MiB và header helmet (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;

  beforeAll(async () => {
    await core.start();
    core.handler = () => ({
      status: 401,
      body: { error: 'invalid_credentials' },
    });
    app = await createTestApp(core);
  });
  afterAll(async () => {
    await app.close();
    await core.stop();
  });

  const post = (body: string) =>
    request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('Content-Type', 'application/json')
      .send(body);

  it('giới hạn là 1.048.576 byte', () => {
    expect(JSON_BODY_LIMIT_BYTES).toBe(1_048_576);
  });

  it('body 1.048.576 byte qua parser và tới controller (400 do kiểm dữ liệu, không phải 413)', async () => {
    const res = await post(jsonBodyOfSize(1_048_576));
    expect(res.status).toBe(400);
  });

  it('body 1.048.577 byte → 413 ProblemDetails, không rò chi tiết', async () => {
    const res = await post(jsonBodyOfSize(1_048_577));
    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    const body = res.body as Record<string, unknown>;
    expect(body.status).toBe(413);
    expect(body.code).toBe('PayloadTooLarge');
    expect(typeof body.correlationId).toBe('string');
    expect(JSON.stringify(body)).not.toMatch(/entity\.too\.large|limit|stack/i);
  });


  it('mọi response có header bảo mật của helmet', async () => {
    const res = await request(app.getHttpServer()).get('/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=/);
    expect(res.headers['content-security-policy']).toMatch(/frame-ancestors 'self'/);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
