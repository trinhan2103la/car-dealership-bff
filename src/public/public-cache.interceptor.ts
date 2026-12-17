import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';

/**
 * Dữ liệu công khai, như nhau với mọi người xem: trình duyệt giữ 30 s, CDN/proxy giữ 60 s và được trả bản cũ thêm
 * 300 s trong lúc làm mới nền. Khớp ISR 60 s của Public_Website. Server Component của Next không đọc header này
 * (nó dùng `next.revalidate` + tag), header chỉ có tác dụng với lượt gọi từ trình duyệt qua rewrite `/api/*`.
 */
export const PUBLIC_CACHE_CONTROL =
  'public, max-age=30, s-maxage=60, stale-while-revalidate=300';

/**
 * Chỉ đặt header khi handler trả về thành công. Lỗi (400, 404, 5xx) đi qua exception filter, không qua `tap`,
 * nên không bao giờ bị cache.
 */
@Injectable()
export class PublicCacheInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const res = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      tap(() => {
        if (!res.headersSent) {
          res.setHeader('Cache-Control', PUBLIC_CACHE_CONTROL);
        }
      }),
    );
  }
}