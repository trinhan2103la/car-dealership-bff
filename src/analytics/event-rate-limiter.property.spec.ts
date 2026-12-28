import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EventRateLimiter } from './event-rate-limiter.js';

/**
 * Property 24: Rate limit event giữ 60 sự kiện đầu.
 * Validates: Requirements 18.8.
 *
 * Với luồng event có timestamp không giảm của nhiều visitor/IP, mọi cửa sổ 60 s của một khóa giữ tối đa 60 event, event giữ
 * là event sớm nhất (không có event bị loại nào đứng trước một event được giữ mà đã đủ chỗ), và giữ + loại = tổng.
 */
const LIMIT = 60;
const WINDOW = 60_000;

interface Item {
  at: number;
  visitor: string;
  ip: string;
}

const stream = (maxGap: number, keys: number) =>
  fc
    .array(
      fc.record({
        gap: fc.integer({ min: 0, max: maxGap }),
        visitor: fc.integer({ min: 0, max: keys - 1 }),
        ip: fc.integer({ min: 0, max: keys - 1 }),
      }),
      { minLength: 1, maxLength: 400 },
    )
    .map((rows) => {
      let at = 1_000_000;
      return rows.map((r): Item => {
        at += r.gap;
        return { at, visitor: `v:${r.visitor}`, ip: `i:${r.ip}` };
      });
    });

/** Chạy limiter qua luồng, trả về quyết định từng event. */
function run(items: Item[], keysOf: (item: Item) => string[]): boolean[] {
  const limiter = new EventRateLimiter(LIMIT, WINDOW);
  return items.map((item) => limiter.tryAccept(keysOf(item), item.at));
}

/** Hàm tham chiếu ngây thơ: đếm lại mọi event đã giữ của khóa trong (at - 60 s, at]. */
function reference(items: Item[], keysOf: (item: Item) => string[]): boolean[] {
  const kept = new Map<string, number[]>();
  return items.map((item) => {
    const keys = keysOf(item);
    const full = keys.some(
      (k) =>
        (kept.get(k) ?? []).filter((t) => item.at - t < WINDOW).length >= LIMIT,
    );
    if (full) return false;
    for (const k of keys) kept.set(k, [...(kept.get(k) ?? []), item.at]);
    return true;
  });
}

describe('Property 24: rate limit event giữ 60 sự kiện đầu', () => {
  it('một khóa: mọi cửa sổ 60 s giữ ≤ 60, giữ + loại = tổng, kết quả khớp hàm tham chiếu', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0, 5, 50, 500, 3000).chain((gap) => stream(gap, 1)),
        (items) => {
          const keysOf = (item: Item) => [item.visitor];
          const decisions = run(items, keysOf);
          expect(decisions).toEqual(reference(items, keysOf));

          const keptTimes = items
            .filter((_, i) => decisions[i])
            .map((item) => item.at);
          const dropped = decisions.filter((d) => !d).length;
          expect(keptTimes.length + dropped).toBe(items.length);
          // Mọi cửa sổ trượt 60 s (bắt đầu tại mỗi event giữ) chứa ≤ 60 event giữ.
          for (const start of keptTimes) {
            expect(
              keptTimes.filter((t) => t >= start && t < start + WINDOW).length,
            ).toBeLessThanOrEqual(LIMIT);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('event giữ là event sớm nhất: event bị loại chỉ khi cửa sổ trước nó đã đủ 60 event giữ', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0, 5, 50, 500).chain((gap) => stream(gap, 1)),
        (items) => {
          const decisions = run(items, (item) => [item.visitor]);
          const keptTimes: number[] = [];
          items.forEach((item, i) => {
            const inWindow = keptTimes.filter(
              (t) => item.at - t < WINDOW,
            ).length;
            // Còn chỗ → phải giữ; hết chỗ → phải loại.
            expect(decisions[i]).toBe(inWindow < LIMIT);
            if (decisions[i]) keptTimes.push(item.at);
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  it('nhiều visitor và IP: giữ + loại = tổng, mỗi visitor và mỗi IP ≤ 60 trong mọi cửa sổ, khớp hàm tham chiếu', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0, 5, 50, 500).chain((gap) => stream(gap, 3)),
        (items) => {
          const keysOf = (item: Item) => [item.visitor, item.ip];
          const decisions = run(items, keysOf);
          expect(decisions).toEqual(reference(items, keysOf));
          expect(
            decisions.filter(Boolean).length +
              decisions.filter((d) => !d).length,
          ).toBe(items.length);

          for (const field of ['visitor', 'ip'] as const) {
            const byKey = new Map<string, number[]>();
            items.forEach((item, i) => {
              if (decisions[i])
                byKey.set(item[field], [
                  ...(byKey.get(item[field]) ?? []),
                  item.at,
                ]);
            });
            for (const times of byKey.values()) {
              for (const start of times) {
                expect(
                  times.filter((t) => t >= start && t < start + WINDOW).length,
                ).toBeLessThanOrEqual(LIMIT);
              }
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('sau 60 s im lặng hạn mức được trả lại đầy đủ', () => {
    fc.assert(
      fc.property(fc.integer({ min: LIMIT, max: 200 }), (burst) => {
        const limiter = new EventRateLimiter(LIMIT, WINDOW);
        const first = Array.from({ length: burst }, () =>
          limiter.tryAccept(['k'], 0),
        );
        expect(first.filter(Boolean)).toHaveLength(LIMIT);
        const later = Array.from({ length: burst }, () =>
          limiter.tryAccept(['k'], WINDOW),
        );
        expect(later.filter(Boolean)).toHaveLength(LIMIT);
      }),
      { numRuns: 50 },
    );
  });
});
