export const EVENT_RATE_LIMIT = 60;
export const EVENT_RATE_WINDOW_MS = 60_000;

const SWEEP_THRESHOLD = 5000;

/**
 * Giới hạn event (Req 18.8): mỗi khóa (visitor id, IP) giữ tối đa `limit` event trong cửa sổ trượt `windowMs`; các event
 * vượt hạn mức bị từ chối và KHÔNG được ghi vào cửa sổ, nên 60 event ĐẦU được giữ và event ở đúng giây thứ 61 (kể từ event
 * được giữ sớm nhất còn trong cửa sổ) được giữ lại. Event chỉ được nhận khi MỌI khóa của nó còn chỗ; khi nhận thì ghi vào
 * mọi khóa (một event bị chặn bởi khóa này không tiêu hao hạn mức của khóa kia).
 *
 * Lớp thuần: đồng hồ do người gọi đưa vào (`now`, mili giây, không giảm). Bộ nhớ trong tiến trình (ADR-007).
 */
export class EventRateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(
    private readonly limit = EVENT_RATE_LIMIT,
    private readonly windowMs = EVENT_RATE_WINDOW_MS,
  ) {}

  /** true = giữ (và ghi nhận vào mọi khóa); false = vượt hạn mức (không ghi nhận). */
  tryAccept(keys: readonly string[], now: number): boolean {
    if (this.windows.size >= SWEEP_THRESHOLD) this.sweep(now);
    const windows = keys.map((key) => this.live(key, now));
    if (windows.some((w) => w.length >= this.limit)) return false;
    for (const w of windows) w.push(now);
    return true;
  }

  /** Cửa sổ còn hiệu lực của khóa (đã bỏ mốc hết hạn); tạo mới nếu chưa có. */
  private live(key: string, now: number): number[] {
    let w = this.windows.get(key);
    if (!w) {
      w = [];
      this.windows.set(key, w);
    }
    let expired = 0;
    while (expired < w.length && now - w[expired] >= this.windowMs) expired += 1;
    if (expired > 0) w.splice(0, expired);
    return w;
  }

  /** Dọn khóa đã hết hạn hoàn toàn để Map không phình theo số visitor/IP. */
  private sweep(now: number): void {
    for (const [key, w] of this.windows) {
      if (w.length === 0 || now - w[w.length - 1] >= this.windowMs) {
        this.windows.delete(key);
      }
    }
  }
}
