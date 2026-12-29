import { DropReason } from './analytics-event.js';

export type DropCounts = Partial<Record<DropReason, number>>;

/**
 * Bộ đếm event bị loại theo `reason`, trong bộ nhớ (Req 18.7), gửi kèm batch kế tiếp tới Core_API.
 * `drain()` lấy và đặt về 0 ngay để gửi đồng thời không trùng; gửi lỗi thì `restore()` cộng trả lại. Mất khi BFF khởi động lại.
 */
export class DropCounter {
  private counts = new Map<DropReason, number>();

  add(reason: DropReason, n = 1): void {
    if (n > 0) this.counts.set(reason, (this.counts.get(reason) ?? 0) + n);
  }

  addAll(counts: DropCounts): void {
    for (const [reason, n] of Object.entries(counts)) {
      this.add(reason as DropReason, n);
    }
  }

  drain(): DropCounts {
    const out: DropCounts = {};
    for (const [reason, n] of this.counts) out[reason] = n;
    this.counts = new Map();
    return out;
  }

  restore(counts: DropCounts): void {
    this.addAll(counts);
  }

  snapshot(): DropCounts {
    return Object.fromEntries(this.counts);
  }
}
