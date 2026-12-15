import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const PUBLIC_WEB_URL_VARIABLE = 'PUBLIC_WEB_URL';
export const REVALIDATE_SECRET_VARIABLE = 'REVALIDATE_SECRET';
export const REVALIDATE_TIMEOUT_VARIABLE = 'REVALIDATE_TIMEOUT_MS';
export const DEFAULT_REVALIDATE_TIMEOUT_MS = 3_000;
/** Header chứa secret; route `app/api/revalidate/route.ts` của Public_Website (P4) so khớp bằng so sánh thời gian hằng số. */
export const REVALIDATE_SECRET_HEADER = 'x-revalidate-secret';
export const REVALIDATE_PATH = '/api/revalidate';

/**
 * On-demand revalidation (ADR-010): sau khi một mutation nội dung thành công ở Core_API, gọi
 * `POST {PUBLIC_WEB_URL}/api/revalidate` với `{ tags }` để Next.js chạy `revalidateTag`.
 *
 * - Lỗi (mạng, timeout, HTTP không 2xx, thiếu secret) CHỈ được log, KHÔNG BAO GIỜ ném: mutation đã thành công ở Core_API,
 *   và ISR `revalidate: 60` vẫn bảo đảm Req 16.6.
 * - `PUBLIC_WEB_URL` trống (P3: Public_Website chưa có) thì bỏ qua, không gọi gì.
 * - Log chỉ có danh sách tag, mã HTTP hoặc loại lỗi. Không bao giờ log secret hay URL.
 */
@Injectable()
export class RevalidateService {
  private readonly logger = new Logger(RevalidateService.name);

  constructor(private readonly config: ConfigService) {}

  async revalidate(
    tags: readonly string[],
    correlationId?: string,
  ): Promise<void> {
    const uniqueTags = [...new Set(tags)];
    const baseUrl = this.config.get<string>(PUBLIC_WEB_URL_VARIABLE)?.trim();
    if (!baseUrl || uniqueTags.length === 0) {
      return;
    }
    const secret = this.config.get<string>(REVALIDATE_SECRET_VARIABLE);
    if (!secret) {
      this.logger.warn(
        `Bỏ qua revalidation: thiếu biến ${REVALIDATE_SECRET_VARIABLE} (tags=${uniqueTags.join(',')}).`,
      );
      return;
    }

    const url = `${baseUrl.replace(/\/+$/, '')}${REVALIDATE_PATH}`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [REVALIDATE_SECRET_HEADER]: secret,
          ...(correlationId ? { 'x-correlation-id': correlationId } : {}),
        },
        body: JSON.stringify({ tags: uniqueTags }),
        signal: AbortSignal.timeout(this.timeoutMs()),
        redirect: 'error',
      });
      if (!response.ok) {
        this.logger.warn(
          `Revalidation bị từ chối: HTTP ${response.status} (tags=${uniqueTags.join(',')}).`,
        );
      }
    } catch (error) {
      const timedOut = (error as { name?: string })?.name === 'TimeoutError';
      // Chủ ý bỏ `error` gốc: message của undici chứa host/địa chỉ.
      this.logger.warn(
        `Revalidation lỗi (${timedOut ? 'timeout' : 'network'}) (tags=${uniqueTags.join(',')}).`,
      );
    }
  }

  private timeoutMs(): number {
    const raw = Number(this.config.get<string>(REVALIDATE_TIMEOUT_VARIABLE));
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REVALIDATE_TIMEOUT_MS;
  }
}