import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCore, FakeReply } from './support/fake-core.js';
import { createTestApp } from './support/app.js';
const MODEL = '3a24dae8-7470-e39f-668f-b851ada88e32';
const SHOWROOM = '3a24dae8-7470-e39f-668f-b851ada88e33';
const valid = {
  consultation: { fullName: 'Nguyễn An', phone: '0912 345 678', consent: true },
  'test-drive': {
    fullName: 'Trần Bình',
    phone: '+84912345678',
    carModelId: MODEL,
    showroomId: SHOWROOM,
    preferredAt: '2026-12-02T10:00:00+07:00',
    consent: true,
  },
  'showroom-contact': {
    fullName: 'Lê Chi',
    phone: '0912345678',
    showroomId: SHOWROOM,
    message: 'Cho tôi hỏi giờ mở cửa',
    consent: true,
  },
} as const;
/** Task 7.21, 7.22 (Req 5, 21.4): 3 endpoint gửi Lead, honeypot, map lỗi, rate limit chung 5/10 phút/IP. */
describe('Public leads (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;
  let reply: FakeReply;
  let ip = 0;
  /** Mỗi test một IP riêng (trust proxy 1 hop + X-Forwarded-For) để bucket không dính nhau. */
  const post = (kind: keyof typeof valid | string, body: object, from = `203.0.113.${ip}`) =>
    request(app.getHttpServer()).post(`/api/public/leads/${kind}`).set('X-Forwarded-For', from).send(body);
  const sentBodies = () =>
    core.requests.filter((r) => r.url === '/api/leads/public').map((r) => JSON.parse(r.body) as Record<string, unknown>);
  beforeAll(async () => {
    await core.start();
    app = await createTestApp(core);
    app.set('trust proxy', 1);
    core.handler = () => reply;
  });
  afterAll(async () => {
    await app.close();
    await core.stop();
  });
  beforeEach(() => {
    ip += 1;
    core.requests.length = 0;
    reply = { status: 200, body: { referenceCode: 'LD-2612-ABC234' } };
  });
  it.each(Object.entries(valid))('%s hợp lệ → 201 với mã tham chiếu, Core nhận đúng type và body đã chuẩn hóa', async (kind, body) => {
    const res = await post(kind, body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ referenceCode: 'LD-2612-ABC234' });
    expect(res.headers['cache-control']).toBe('no-store');
    const [sent] = sentBodies();
    expect(sent.type).toBe({ consultation: 'Consultation', 'test-drive': 'TestDrive', 'showroom-contact': 'ShowroomContact' }[kind]);
    expect(sent.honeypot).toBe(false);
    expect(sent.consent).toBe(true);
    // Service_Credential không kèm Admin_User.
    const token = String(core.requests[0].headers.authorization).replace(/^Bearer /, '');
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    expect(claims.sub).toBeUndefined();
  });
  it('mọi trường sai được liệt kê trong một 400, không gọi Core_API', async () => {
    const res = await post('test-drive', { fullName: 'A', phone: '123', email: 'x', consent: false, preferredAt: '2026-12-02T10:00:00' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['carModelId', 'consent', 'email', 'fullName', 'phone', 'preferredAt', 'showroomId']);
    expect(sentBodies()).toHaveLength(0);
  });
  it('honeypot `website` → gọi Core với honeypot=true, phản hồi giống thật', async () => {
    const res = await post('consultation', { ...valid.consultation, website: 'http://spam.example' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ referenceCode: 'LD-2612-ABC234' });
    expect(sentBodies()[0].honeypot).toBe(true);
    expect(sentBodies()[0]).not.toHaveProperty('website');
  });
  it('honeypot với dữ liệu sai vẫn 201 cùng dạng (không lộ luật validate)', async () => {
    reply = { status: 400, body: { error: { validationErrors: [{ message: 'x', members: ['fullName'] }] } } };
    const res = await post('showroom-contact', { fullName: 'A', website: 'x' });
    expect(res.status).toBe(201);
    expect(res.body.referenceCode).toMatch(/^LD-\d{4}-[A-HJKMNP-Z2-9]{6}$/);
  });
  it('Core_API 400 → 400 theo trường', async () => {
    reply = { status: 400, body: { error: { code: null, message: 'Dữ liệu không hợp lệ.', validationErrors: [{ message: 'Mẫu xe không còn mở bán.', members: ['carModelId'] }] } } };
    const res = await post('consultation', { ...valid.consultation, carModelId: MODEL });
    expect(res.status).toBe(400);
    expect(res.body.errors.carModelId).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain('referenceCode');
  });
  it('Core_API 5xx → lỗi không có mã tham chiếu', async () => {
    reply = { status: 500, body: { error: { message: 'boom' } } };
    const res = await post('consultation', valid.consultation);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(res.body)).not.toContain('referenceCode');
  });
  it('request thứ 6 trong 10 phút (lẫn 3 loại + 1 request lỗi) → 429 + Retry-After, không gọi Core; IP khác không bị ảnh hưởng', async () => {
    const statuses = [
      (await post('consultation', valid.consultation)).status,
      (await post('test-drive', valid['test-drive'])).status,
      (await post('showroom-contact', valid['showroom-contact'])).status,
      (await post('consultation', { fullName: 'A' })).status,
      (await post('test-drive', valid['test-drive'])).status,
    ];
    expect(statuses).toEqual([201, 201, 201, 400, 201]);
    const calls = sentBodies().length;
    const blocked = await post('showroom-contact', valid['showroom-contact']);
    expect(blocked.status).toBe(429);
    expect(blocked.body.status).toBe(429);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(600);
    expect(sentBodies()).toHaveLength(calls);
    // Request lỗi validation cũng bị chặn khi đã hết lượt.
    expect((await post('consultation', {})).status).toBe(429);
    expect((await post('consultation', valid.consultation, '198.51.100.7')).status).toBe(201);
  });
  it('loại không tồn tại → 404', async () => {
    expect((await post('newsletter', valid.consultation)).status).toBe(404);
  });
});
