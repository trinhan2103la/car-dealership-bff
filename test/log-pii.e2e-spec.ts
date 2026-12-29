import fs from 'node:fs';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { FakeCore, FakeReply } from './support/fake-core.js';

/**
 * Ngày 241 (Req 21.12, 22.13): chạy các kịch bản sinh log (gửi Lead có PII, đăng nhập sai, lỗi 500 từ Core_API,
 * request mang JWT/cookie/Edge key) rồi quét TOÀN BỘ log BFF ghi ra; không được chứa PII, mật khẩu, JWT, connection string.
 *
 * Log chạy ở chế độ production (JSON thuần, không pino-pretty worker) và mức `trace` để bắt được mọi dòng.
 * pino ghi qua sonic-boom bằng `fs.writeSync`; Nest Logger (ProblemDetailsFilter...) đi qua pino sau `useLogger`.
 * Bắt cả `process.stdout/stderr.write` phòng khi có chỗ ghi thẳng ra console.
 */
const MARK = {
  fullName: 'Hoàng Thị PiiMarkerName',
  phone: '0987 654 321',
  normalizedPhone: '+84987654321',
  email: 'pii.marker@example.com',
  message: 'PiiMarkerMessage nội dung riêng tư',
  password: 'PiiMarkerPassword!42',
  // Dựng lúc chạy (không để chuỗi dạng JWT trong mã nguồn, gitleaks sẽ báo).
  jwt: [
    Buffer.from('{"alg":"ES256"}').toString('base64url'),
    Buffer.from('{"sub":"pii-marker"}').toString('base64url'),
    'PiiMarkerSignature',
  ].join('.'),
  connectionString:
    'Host=db.internal;Database=cdp;Username=cdp;Password=PiiMarkerDbSecret',
  cookie: 'cdp_rt=PiiMarkerRefreshCookie',
};
const SHOWROOM = '3a24dae8-7470-e39f-668f-b851ada88e33';

describe('Log không chứa PII hay secret (e2e)', () => {
  const core = new FakeCore();
  let app: NestExpressApplication;
  let reply: FakeReply;
  const captured: string[] = [];
  const restore: Array<() => void> = [];

  const capture = (chunk: unknown) => {
    captured.push(
      typeof chunk === 'string'
        ? chunk
        : Buffer.isBuffer(chunk) || chunk instanceof Uint8Array
          ? Buffer.from(chunk).toString('utf8')
          : String(chunk),
    );
  };

  beforeAll(async () => {
    // Đặt trước khi import AppModule: LoggerModule.forRoot đọc NODE_ENV/LOG_LEVEL lúc nạp module.
    process.env.NODE_ENV = 'production';
    process.env.LOG_LEVEL = 'trace';

    const writeSync = fs.writeSync.bind(fs);
    const spy = vi.spyOn(fs, 'writeSync').mockImplementation(((
      fd: number,
      data: unknown,
      ...rest: unknown[]
    ) => {
      if (fd === 1 || fd === 2) {
        capture(data);
        return typeof data === 'string'
          ? Buffer.byteLength(data)
          : (data as Uint8Array).length;
      }
      return (writeSync as (...a: unknown[]) => number)(fd, data, ...rest);
    }) as typeof fs.writeSync);
    restore.push(() => spy.mockRestore());
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => {
        capture(chunk);
        const cb = rest.find((r) => typeof r === 'function') as
          | (() => void)
          | undefined;
        cb?.();
        return true;
      }) as typeof stream.write;
      restore.push(() => {
        stream.write = original;
      });
    }

    await core.start();
    core.handler = () => reply;
    const { createTestApp } = await import('./support/app.js');
    const { Logger } = await import('nestjs-pino');
    app = await createTestApp(core, { NODE_ENV: 'production' });
    app.useLogger(app.get(Logger));
  });

  afterAll(async () => {
    await app?.close();
    await core.stop();
    for (const r of restore.reverse()) r();
  });

  beforeEach(() => {
    reply = { status: 200, body: {} };
  });

  it('chạy các kịch bản sinh log', async () => {
    const server = app.getHttpServer();

    // 1. Lead hợp lệ có PII.
    reply = { status: 200, body: { referenceCode: 'LD-2612-ABC234' } };
    const lead = await request(server)
      .post('/api/public/leads/showroom-contact')
      .send({
        fullName: MARK.fullName,
        phone: MARK.phone,
        email: MARK.email,
        showroomId: SHOWROOM,
        message: MARK.message,
        consent: true,
      });
    expect(lead.status).toBe(201);

    // 2. Lead sai dữ liệu (log 4xx) vẫn mang PII trong body.
    const badLead = await request(server)
      .post('/api/public/leads/consultation')
      .send({ fullName: MARK.fullName, phone: '1', email: MARK.email });
    expect(badLead.status).toBe(400);

    // 3. Đăng nhập sai mật khẩu, kèm cookie và header nhạy cảm.
    reply = {
      status: 401,
      body: {
        error: 'invalid_credentials',
        message: 'Email hoặc mật khẩu không đúng.',
      },
    };
    const login = await request(server)
      .post('/api/admin/auth/login')
      .set('Cookie', MARK.cookie)
      .set('X-Edge-Key', 'PiiMarkerEdgeKey')
      .send({ email: MARK.email, password: MARK.password });
    expect(login.status).toBe(401);

    // 4. Bearer JWT không hợp lệ + query chứa token.
    const me = await request(server)
      .get(`/api/admin/auth/me?token=${MARK.jwt}`)
      .set('Authorization', `Bearer ${MARK.jwt}`);
    expect(me.status).toBe(401);

    // 5. Core_API lỗi 500 với body rò connection string và stack trace.
    reply = {
      status: 500,
      body: {
        error: {
          message: `Npgsql failed: ${MARK.connectionString}`,
          details: `at Foo.Bar() in /app/src/Foo.cs:line 12 ${MARK.connectionString}`,
        },
      },
    };
    const boom = await request(server)
      .post('/api/public/leads/consultation')
      .send({ fullName: MARK.fullName, phone: MARK.phone, consent: true });
    expect(boom.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(boom.body)).not.toContain('PiiMarkerDbSecret');

    // Cho logger async (nếu có) xả hết.
    await new Promise((r) => setTimeout(r, 50));
  });

  it('đã bắt được log thật (tránh test xanh giả vì không bắt được gì)', () => {
    const all = captured.join('');
    expect(all).toContain('Correlation_Id');
    expect(all).toContain('/api/public/leads/showroom-contact');
    expect(all).toContain('/api/admin/auth/login');
    expect(all).toMatch(/"level":50/); // dòng error cho 5xx
  });

  it.each(Object.entries(MARK))('log không chứa %s', (_name, marker) => {
    const all = captured.join('');
    expect(all).not.toContain(marker);
  });

  it.each([
    'PiiMarker',
    'PiiMarkerEdgeKey',
    'Password=',
    'eyJhbGciOi',
    '0987654321',
    '987654321',
  ])('log không chứa mảnh "%s"', (marker) => {
    expect(captured.join('')).not.toContain(marker);
  });
});
