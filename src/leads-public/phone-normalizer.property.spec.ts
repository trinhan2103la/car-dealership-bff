import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone-normalizer.js';

/**
 * Property 4 (task 7.3, Req 5.2, 11.1), phía TypeScript: 9 chữ số + tiền tố `0`/`84`/`+84`, chèn ngẫu nhiên dấu cách, chấm,
 * gạch nối → luôn ra `+84` + đúng 9 chữ số đó; chuẩn hóa là idempotent; sai số chữ số hoặc có ký tự lạ thì bị từ chối.
 * Phía C# cùng luật: `PhoneNumberProperties.cs` ở Core Domain.Tests.
 */
const digits9 = fc.stringMatching(/^[0-9]{9}$/);
const prefix = fc.constantFrom('0', '84', '+84');
const separator = fc.constantFrom('', ' ', '.', '-', '  ', ' - ');

/** Chèn dấu phân cách ngẫu nhiên giữa các ký tự (và ở hai đầu). */
const sprinkle = (raw: string) =>
  fc.array(separator, { minLength: raw.length + 1, maxLength: raw.length + 1 }).map((seps) =>
    seps.map((s, i) => s + (raw[i] ?? '')).join(''),
  );

describe('Property 4: chuẩn hóa số điện thoại (TS)', () => {
  it('tiền tố hợp lệ + 9 chữ số + dấu phân cách bất kỳ → +84 + 9 chữ số', () => {
    fc.assert(
      fc.property(
        fc.tuple(prefix, digits9).chain(([p, d]) => sprinkle(p + d).map((input) => ({ input, d }))),
        ({ input, d }) => {
          expect(normalizePhone(input)).toBe(`+84${d}`);
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('idempotent: chuẩn hóa kết quả lần nữa không đổi', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.tuple(prefix, digits9).map(([p, d]) => p + d)), (input) => {
        const once = normalizePhone(input);
        if (once !== null) expect(normalizePhone(once)).toBe(once);
      }),
      { numRuns: 3000 },
    );
  });

  it('chỉ nhận khi phần sau tiền tố là đúng 9 chữ số (ví dụ 0 + 10 chữ số, 84 + 8 chữ số đều sai)', () => {
    fc.assert(
      fc.property(
        prefix,
        fc.stringMatching(/^[0-9]{0,15}$/).filter((d) => d.length !== 9),
        (p, d) => {
          const input = p + d;
          const ok = /^(?:\+84|84|0)[0-9]{9}$/.test(input);
          expect(normalizePhone(input) !== null).toBe(ok);
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('ký tự ngoài chữ số ASCII và dấu cách/chấm/gạch (trừ + đầu) thì bị từ chối', () => {
    const bad = fc.constantFrom('\t', '\n', '(', ')', 'a', '٣', '/', '_', '+', '０');
    fc.assert(
      fc.property(prefix, digits9, bad, fc.nat(9), (p, d, ch, at) => {
        const body = d.slice(0, at) + ch + d.slice(at);
        expect(normalizePhone(p + body)).toBeNull();
      }),
      { numRuns: 2000 },
    );
  });
});
