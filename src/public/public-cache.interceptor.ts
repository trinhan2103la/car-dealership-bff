import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';

/**
 * Dữ liệu công khai: trình duyệt giữ 30 s, CDN giữ 60 s + stale 300 s (khớp ISR 60 s). Header chỉ có tác dụng với lượt gọi từ trình duyệt qua rewrite `/api/*`;
 * Server Component của Next dùng `next.revalidate` + tag.
 */
export const PUBLIC_CACHE_CONTROL =
  'public, max-age=30, s-maxage=60, stale-while-revalidate=300';

/** Chỉ đặt header khi handler thành công; lỗi đi qua exception filter, không qua `tap`, nên không bị cache. */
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