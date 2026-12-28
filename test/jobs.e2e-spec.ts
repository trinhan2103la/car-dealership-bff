import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './support/app.js';
import { FakeCore, TEST_EDGE_KEY } from './support/fake-core.js';

const TOKEN = 'job-trigger-token-for-tests-0123456789abcdef0123456789abcdef';

const claimsOf = (authorization: unknown) =>
  JSON.parse(
    Buffer.from(String(authorization).replace(/^Bearer /, '').split('.')[1], 'base64url').toString('utf8'),
  ) as Record<string, unknown>;

/** Task 8.17 (Req 19.1, 19.12; ADR-009): cổng `POST /internal/jobs/:name` cho cron GitHub Actions. */
describe('Jobs trigger (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;

  const post = (name: string, token?: string) => {
    const req = request(app.getHttpServer()).post(`/internal/jobs/${name}`);
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };

  beforeAll(async () => {
    await core.start();
    app = await createTestApp(core, { JOB_TRIGGER_TOKEN: TOKEN });
  });

  afterAll(async () => {
    await app.close();
    await core.stop();
  });

  beforeEach(() => {
    core.requests.length = 0;
    core.handler = (req) =>
      req.url === '/api/jobs/analytics-aggregate'
        ? { status: 200, body: { skipped: false, daysSucceeded: 2, daysFailed: 0 } }
        : { status: 200, body: { skipped: false, deletedRows: 12000, batches: 3 } };
  });

  afterEach(() => {
    process.env.JOB_TRIGGER_TOKEN = TOKEN;
  });

  it('token đúng → 200, chuyển sang Core_API bằng Service_Credential scope=jobs (không có danh tính admin)', async () => {
    const res = await post('analytics-aggregate', TOKEN);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ skipped: false, daysSucceeded: 2, daysFailed: 0 });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(core.requests).toHaveLength(1);
    const [sent] = core.requests;
    expect(sent.method).toBe('POST');
    expect(sent.url).toBe('/api/jobs/analytics-aggregate');
    expect(sent.headers['x-edge-key']).toBe(TEST_EDGE_KEY);
    const claims = claimsOf(sent.headers.authorization);
    expect(claims.scope).toBe('jobs');
    expect(claims.iss).toBe('bff');
    expect(claims.aud).toBe('core-api');
    expect(claims.sub).toBeUndefined();
    expect(claims.sid).toBeUndefined();
    // Token cron không bao giờ được chuyển sang Core_API.
    expect(JSON.stringify(sent.headers)).not.toContain(TOKEN);
  });

  it('analytics-retention cũng được chuyển tiếp và trả nguyên body của Core_API', async () => {
    const res = await post('analytics-retention', TOKEN);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ skipped: false, deletedRows: 12000, batches: 3 });
    expect(core.requests.map((r) => r.url)).toEqual(['/api/jobs/analytics-retention']);
  });

  it.each([
    ['thiếu token', undefined],
    ['token sai', 'wrong-token'],
    ['token sai một ký tự', `${TOKEN.slice(0, -1)}X`],
    ['token rỗng', ''],
  ])('%s → 404, không gọi Core_API', async (_name, token) => {
    const res = await post('analytics-aggregate', token);

    expect(res.status).toBe(404);
    expect(core.requests).toHaveLength(0);
  });

  it('header Authorization không phải Bearer → 404', async () => {
    const res = await request(app.getHttpServer())
      .post('/internal/jobs/analytics-aggregate')
      .set('Authorization', `Basic ${TOKEN}`);

    expect(res.status).toBe(404);
    expect(core.requests).toHaveLength(0);
  });

  it('tên job lạ, kể cả khi token đúng → 404, không gọi Core_API', async () => {
    for (const name of ['unknown-job', 'analytics-aggregate-x', '..%2Fapi%2Fanalytics']) {
      const res = await post(name, TOKEN);
      expect(res.status).toBe(404);
    }
    expect(core.requests).toHaveLength(0);
  });

  it('chưa cấu hình JOB_TRIGGER_TOKEN → 404 dù gửi token nào (kể cả rỗng)', async () => {
    delete process.env.JOB_TRIGGER_TOKEN;

    expect((await post('analytics-aggregate', TOKEN)).status).toBe(404);
    expect((await post('analytics-aggregate')).status).toBe(404);
    expect(core.requests).toHaveLength(0);
  });

  it('chỉ nhận POST', async () => {
    const res = await request(app.getHttpServer())
      .get('/internal/jobs/analytics-aggregate')
      .set('Authorization', `Bearer ${TOKEN}`);

    expect(res.status).toBe(404);
    expect(core.requests).toHaveLength(0);
  });

  it('Core_API lỗi → trả ProblemDetails, không lộ nội dung lỗi gốc', async () => {
    core.handler = () => ({ status: 503, body: { error: { message: 'secret-host.internal exploded' } } });

    const res = await post('analytics-aggregate', TOKEN);

    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.text).not.toContain('secret-host.internal');
    expect(res.text).not.toContain(TOKEN);
  });
});
