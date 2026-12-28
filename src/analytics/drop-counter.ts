import { DropReason } from './analytics-event.js';

export type DropCounts = Partial<Record<DropReason, number>>;

/**
 * Bộ đếm event bị loại theo `reason`, trong bộ nhớ (Req 18.7, design "Drop counter"). Gửi kèm batch kế tiếp tới Core_API.
 *
 * `drain()` lấy toàn bộ số đếm và đặt về 0 NGAY (để hai lần gửi đồng thời không gửi trùng một số đếm). Core_API trả 2xx thì
 * số đã lấy coi như đã gửi xong; lỗi hoặc không phải 2xx thì `restore()` cộng trả lại, giữ nguyên cho batch sau.
 * Số chưa gửi mất khi BFF khởi động lại (chấp nhận được: chỉ phục vụ quan sát).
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
