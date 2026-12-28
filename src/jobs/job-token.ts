import { createHash, timingSafeEqual } from 'node:crypto';

export const JOB_TRIGGER_TOKEN_VARIABLE = 'JOB_TRIGGER_TOKEN';

/** Lấy token từ header `Authorization: Bearer <token>`; thiếu hoặc sai dạng → undefined. */
export function bearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '');
  return match?.[1];
}

/**
 * So token cron với `JOB_TRIGGER_TOKEN` bằng so sánh thời gian hằng số. Cả hai vế được băm SHA-256 trước để độ dài bằng nhau
 * (`timingSafeEqual` ném lỗi khi độ dài khác nhau, và lệch độ dài cũng là một kênh rò rỉ). Thiếu một trong hai vế → false.
 */
export function jobTokenMatches(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
