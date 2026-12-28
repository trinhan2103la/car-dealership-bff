import { describe, expect, it } from 'vitest';
import { bearerToken, jobTokenMatches } from './job-token.js';

describe('bearerToken', () => {
  it('lấy token từ Authorization: Bearer', () => {
    expect(bearerToken('Bearer abc123')).toBe('abc123');
    expect(bearerToken('bearer abc123')).toBe('abc123');
  });

  it.each([undefined, '', 'Bearer', 'Bearer ', 'Basic abc', 'abc', 'Bearer a b'])(
    'sai dạng %j → undefined',
    (header) => {
      expect(bearerToken(header)).toBeUndefined();
    },
  );
});

describe('jobTokenMatches', () => {
  const expected = 'a'.repeat(64);

  it('đúng token → true', () => {
    expect(jobTokenMatches(expected, expected)).toBe(true);
  });

  it.each([
    ['sai một ký tự', `${'a'.repeat(63)}b`],
    ['ngắn hơn', 'a'.repeat(10)],
    ['dài hơn', 'a'.repeat(200)],
    ['cùng phần đầu', `${expected}x`],
    ['rỗng', ''],
  ])('%s → false, không ném lỗi', (_name, provided) => {
    expect(jobTokenMatches(provided, expected)).toBe(false);
  });

  it('thiếu token gửi lên hoặc chưa cấu hình → false', () => {
    expect(jobTokenMatches(undefined, expected)).toBe(false);
    expect(jobTokenMatches(expected, undefined)).toBe(false);
    expect(jobTokenMatches(undefined, undefined)).toBe(false);
    expect(jobTokenMatches('', '')).toBe(false);
  });
});
