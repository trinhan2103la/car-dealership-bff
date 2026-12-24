import { readFileSync } from 'node:fs';
import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerException } from '@nestjs/throttler';
import { describe, expect, it, vi } from 'vitest';
import { LeadsThrottlerGuard } from '../common/rate-limit/leads-throttler.js';
import { CoreApiClient } from '../core-api/core-api.client.js';
import {
  honeypotBody,
  isHoneypot,
  isIsoWithOffset,
  LeadKind,
  parseLead,
} from './leads-public.schema.js';
import { fakeReferenceCode, LeadsPublicService } from './leads-public.service.js';
import { normalizePhone } from './phone-normalizer.js';
const vectors = JSON.parse(
  readFileSync(new URL('./phone.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''),
) as { valid: { input: string; normalized: string }[]; invalid: string[] };
const fieldsOf = (kind: LeadKind, body: unknown): string[] => {
  try {
    parseLead(kind, body);
    return [];
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const res = (error as BadRequestException).getResponse() as {
      validationErrors: { members: string[] }[];
    };
    return res.validationErrors.flatMap((v) => v.members).sort();
  }
};
const consult = (over: Record<string, unknown> = {}) => ({
  fullName: 'Nguyễn An',
  phone: '0912345678',
  consent: true,
  ...over,
});
describe('normalizePhone (bản sao phone.json dùng chung với Core_API)', () => {
  it.each(vectors.valid.map((v) => [v.input, v.normalized]))('%j → %s', (input, normalized) => {
    expect(normalizePhone(input)).toBe(normalized);
  });
  it.each(vectors.invalid.map((v) => [v]))('%j → null', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
  it('không phải chuỗi → null', () => {
    expect(normalizePhone(912345678)).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
  });
});
describe('parseLead', () => {
  it.each([
    [1, false],
    [2, true],
    [100, true],
    [101, false],
  ])('họ tên %i ký tự → hợp lệ: %s', (length, ok) => {
    expect(fieldsOf('consultation', consult({ fullName: 'a'.repeat(length) }))).toEqual(ok ? [] : ['fullName']);
  });
  it('họ tên được trim trước khi đếm', () => {
    expect(fieldsOf('consultation', consult({ fullName: '  a  ' }))).toEqual(['fullName']);
    expect(parseLead('consultation', consult({ fullName: '  An  ' })).fullName).toBe('An');
  });
  it('email 254 ký tự hợp lệ, 255 bị từ chối; rỗng = không có', () => {
    const email = (n: number) => `${'a'.repeat(n - '@example.com'.length)}@example.com`;
    expect(email(254)).toHaveLength(254);
    expect(fieldsOf('consultation', consult({ email: email(254) }))).toEqual([]);
    expect(fieldsOf('consultation', consult({ email: email(255) }))).toEqual(['email']);
    expect(parseLead('consultation', consult({ email: '  ' })).email).toBeUndefined();
    expect(fieldsOf('consultation', consult({ email: 'not-an-email' }))).toEqual(['email']);
  });
  it('consent phải đúng true', () => {
    for (const consent of [false, 'true', 1, undefined]) {
      expect(fieldsOf('consultation', consult({ consent }))).toEqual(['consent']);
    }
  });
  it('liên hệ showroom: nội dung 10–1000 ký tự và showroom bắt buộc', () => {
    const contact = (message: string) => ({ ...consult(), message, showroomId: '3a24dae8-7470-e39f-668f-b851ada88e33' });
    expect(fieldsOf('showroom-contact', contact('a'.repeat(9)))).toEqual(['message']);
    expect(fieldsOf('showroom-contact', contact('a'.repeat(10)))).toEqual([]);
    expect(fieldsOf('showroom-contact', contact('a'.repeat(1000)))).toEqual([]);
    expect(fieldsOf('showroom-contact', contact('a'.repeat(1001)))).toEqual(['message']);
    expect(fieldsOf('showroom-contact', consult({ message: 'a'.repeat(20) }))).toEqual(['showroomId']);
  });
  it('lái thử: thời điểm ISO 8601 bắt buộc có offset', () => {
    const td = (preferredAt: unknown) => ({
      ...consult(),
      carModelId: '3a24dae8-7470-e39f-668f-b851ada88e32',
      showroomId: '3a24dae8-7470-e39f-668f-b851ada88e33',
      preferredAt,
    });
    expect(fieldsOf('test-drive', td('2026-12-02T10:00:00+07:00'))).toEqual([]);
    expect(fieldsOf('test-drive', td('2026-12-02T03:00:00Z'))).toEqual([]);
    for (const bad of ['2026-12-02T10:00:00', '2026-12-02', '02/12/2026 10:00', '2026-13-40T10:00:00+07:00', 1764644400000]) {
      expect(fieldsOf('test-drive', td(bad))).toEqual(['preferredAt']);
    }
  });
  it('chỉ gửi các trường đã biết, kèm type và honeypot=false', () => {
    const parsed = parseLead('consultation', consult({ evil: 1, website: '' }));
    expect(parsed).toEqual({ type: 'Consultation', fullName: 'Nguyễn An', phone: '0912345678', consent: true, honeypot: false });
  });
});
describe('honeypot', () => {
  it('chỉ coi là bot khi `website` có giá trị', () => {
    expect(isHoneypot({ website: 'x' })).toBe(true);
    expect(isHoneypot({ website: '  ' })).toBe(false);
    expect(isHoneypot({})).toBe(false);
    expect(isHoneypot(null)).toBe(false);
  });
  it('body honeypot giữ chuỗi/GUID/ISO hợp lệ, bỏ phần còn lại', () => {
    const body = honeypotBody('test-drive', { fullName: 1, phone: '09', carModelId: 'x', preferredAt: '2026-12-02T10:00', website: 'y' });
    expect(body).toEqual({
      type: 'TestDrive', fullName: undefined, phone: '09', email: undefined, message: undefined,
      carModelId: undefined, showroomId: undefined, preferredAt: undefined, consent: false, honeypot: true,
    });
  });
  it('mã giả cùng dạng mã thật, tháng theo GMT+7', () => {
    expect(fakeReferenceCode(new Date('2026-11-30T18:00:00Z'))).toMatch(/^LD-2612-[A-HJKMNP-Z2-9]{6}$/);
  });
});
describe('LeadsPublicService', () => {
  it('dữ liệu sai (ISO không offset) bị từ chối mà KHÔNG gọi Core_API', async () => {
    const core = { for: vi.fn() } as unknown as CoreApiClient;
    const service = new LeadsPublicService(core);
    await expect(service.submit('test-drive', { ...consult(), preferredAt: '2026-12-02T10:00:00' })).rejects.toBeInstanceOf(BadRequestException);
    expect(core.for).not.toHaveBeenCalled();
  });
  it('isIsoWithOffset', () => {
    expect(isIsoWithOffset('2026-12-02T10:00+07:00')).toBe(true);
    expect(isIsoWithOffset('2026-12-02T10:00:00.1234567-05:30')).toBe(true);
    expect(isIsoWithOffset('2026-12-02T10:00:00+0700')).toBe(false);
  });
});
describe('LeadsThrottlerGuard', () => {
  const context = (ip: string, headers: Record<string, string> = {}) =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ ip }),
        getResponse: () => ({ setHeader: (k: string, v: string) => (headers[k] = v) }),
      }),
    }) as unknown as ExecutionContext;
  const guard = (env: Record<string, string> = {}) => new LeadsThrottlerGuard(new ConfigService(env));
  it('5 lần / 10 phút / IP; lần 6 → 429 với Retry-After còn lại; hết cửa sổ thì mở lại', () => {
    const g = guard();
    let now = 1_000_000;
    g.now = () => now;
    for (let i = 0; i < 5; i++) expect(g.canActivate(context('1.1.1.1'))).toBe(true);
    now += 60_000;
    const headers: Record<string, string> = {};
    expect(() => g.canActivate(context('1.1.1.1', headers))).toThrow(ThrottlerException);
    expect(headers['Retry-After']).toBe('540');
    expect(g.canActivate(context('2.2.2.2'))).toBe(true);
    now += 540_000;
    expect(g.canActivate(context('1.1.1.1'))).toBe(true);
  });
  it('Retry-After luôn ít nhất 1 giây', () => {
    const g = guard({ LEADS_RATE_LIMIT: '1', LEADS_RATE_WINDOW_MS: '1000' });
    let now = 0;
    g.now = () => now;
    g.canActivate(context('1.1.1.1'));
    now = 999.9;
    const headers: Record<string, string> = {};
    expect(() => g.canActivate(context('1.1.1.1', headers))).toThrow(ThrottlerException);
    expect(headers['Retry-After']).toBe('1');
  });
});
