import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { RevalidateService } from './revalidate.service.js';

/** Nhóm nội dung mà một controller thay đổi; quyết định tag cần làm mới. */
export type RevalidateKind = 'catalog' | 'showrooms' | 'settings';

export const REVALIDATE_KIND_KEY = 'cdp:revalidate-kind';

/**
 * Đánh dấu controller/route: mutation (không phải GET/HEAD/OPTIONS) thành công thì làm mới tag tương ứng trên Public_Website.
 * Chỉ chạy khi handler trả về thành công, tức Core_API đã trả 2xx (lỗi từ Core_API làm `unwrap` ném, interceptor không chạy).
 */
export const RevalidateAfter = (kind: RevalidateKind): MethodDecorator & ClassDecorator =>
  SetMetadata(REVALIDATE_KIND_KEY, kind);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Tag theo ADR-010. Quy ước thống nhất với Public_Website (P4): `cars:list`, `home`, `car:{brandSlug}/{modelSlug}`, `showrooms`,
 * `settings`. Tag của từng mẫu xe chỉ thêm được khi phản hồi của Core_API có đủ `brandSlug` và `slug`; nếu không thì
 * `cars:list` + `home` và ISR 60 giây là lưới an toàn.
 */
export function tagsFor(kind: RevalidateKind, body: unknown): string[] {
  switch (kind) {
    case 'showrooms':
      return ['showrooms'];
    case 'settings':
      return ['settings', 'home'];
    case 'catalog': {
      const tags = ['cars:list', 'home'];
      const record =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)
          : {};
      if (
        typeof record.brandSlug === 'string' &&
        typeof record.slug === 'string'
      ) {
        tags.push(`car:${record.brandSlug}/${record.slug}`);
      }
      return tags;
    }
  }
}

@Injectable()
export class RevalidateInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly revalidate: RevalidateService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const kind = this.reflector.getAllAndOverride<RevalidateKind | undefined>(
      REVALIDATE_KIND_KEY,
      [context.getHandler(), context.getClass()],
    );
    const req = context
      .switchToHttp()
      .getRequest<Request & { correlationId?: string }>();
    if (!kind || SAFE_METHODS.has(req.method)) {
      return next.handle();
    }
    return next.handle().pipe(
      tap((body) => {
        // Không await: admin không phải chờ Public_Website. revalidate() không bao giờ ném.
        void this.revalidate
          .revalidate(tagsFor(kind, body), req.correlationId)
          .catch(() => undefined);
      }),
    );
  }
}