import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { LOGIN_THROTTLER, REFRESH_THROTTLER } from '../auth/auth.constants.js';
import { unwrap } from '../core-api/core-api.client.js';
import { CoreApiClient } from '../core-api/core-api.client.js';
import { parseCarListQuery, SLUG } from './public-query.js';
import { PublicCacheInterceptor } from './public-cache.interceptor.js';
import { projectPublicSettings } from './public-settings.js';

type PublicRequest = Request & { correlationId?: string };

/**
 * Endpoint công khai cho Public_Website (ẩn danh, không cần đăng nhập). Gọi Core_API bằng Service_Credential scope `bff`
 * KHÔNG kèm Admin_User. Chỉ dữ liệu công khai: Showroom Active và các khóa Website_Setting công khai (Req 4.1, 16.9).
 *
 * Trình duyệt cũng gọi được qua rewrite `/api/*` của Public_Website (lọc danh sách xe phía client), nên:
 * - phản hồi thành công có `Cache-Control` công khai ({@link PublicCacheInterceptor});
 * - giới hạn tần suất bằng throttler `public` (chỉ throttler này; login/refresh không áp ở đây).
 */
@ApiTags('Public')
@ApiTooManyRequestsResponse({ description: 'Vượt giới hạn tần suất, kèm header Retry-After.' })
@UseGuards(ThrottlerGuard)
@SkipThrottle({ [LOGIN_THROTTLER]: true, [REFRESH_THROTTLER]: true })
@UseInterceptors(PublicCacheInterceptor)
@Controller('api/public')
export class PublicController {
  constructor(private readonly core: CoreApiClient) {}

  /** Chỉ khóa công khai; khóa không công khai vắng mặt hoàn toàn (kể cả null). */
  @Get('settings')
  async settings(@Req() req: PublicRequest) {
    const body = unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/settings/site/public'),
    );
    return projectPublicSettings(body);
  }

  /** Showroom Active, sắp theo tên. `province` tùy chọn. */
  @Get('showrooms')
  async showrooms(
    @Req() req: PublicRequest,
    @Query('province') province?: string,
  ) {
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/showrooms/public', {
          params: {
            query: (typeof province === 'string' && province.trim() !== ''
              ? { province: province.trim().slice(0, 100) }
              : {}) as never,
          },
        }),
    );
  }

  /** Xe nổi bật trang chủ (Core chọn và giới hạn số lượng; Req 1.4–1.6). Dữ liệu công khai, không kèm Admin_User. */
  @Get('home-cars')
  async homeCars(@Req() req: PublicRequest) {
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/catalog/public/home-cars'),
    );
  }

  /** Thương hiệu Active có ít nhất một mẫu xe Published (Core lọc; Req 1.2–1.3). */
  @Get('brands')
  async brands(@Req() req: PublicRequest) {
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/catalog/public/brands'),
    );
  }

  /**
   * Danh sách xe Published có lọc, sắp xếp, phân trang (Req 2). BFF chỉ kiểm định dạng tham số; tham số sai nghiệp vụ
   * Core_API trả 400 và mapper đổi sang ProblemDetails theo tham số (Req 2.17).
   */
  @Get('cars')
  async cars(@Req() req: PublicRequest, @Query() query: Record<string, unknown>) {
    const parsed = parseCarListQuery(query);
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/catalog/public/car-models', {
          params: { query: parsed as never },
        }),
    );
  }

  /** Chi tiết xe: { carModel }, hoặc { redirect } khi một trong hai Slug là Slug cũ; 404 nếu không có (Req 3.8–3.9). */
  @Get('cars/:brandSlug/:modelSlug')
  async car(
    @Req() req: PublicRequest,
    @Param('brandSlug') brandSlug: string,
    @Param('modelSlug') modelSlug: string,
  ) {
    if (!SLUG.test(brandSlug) || !SLUG.test(modelSlug)) {
      throw new NotFoundException();
    }
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/catalog/public/car-models/by-slug', {
          params: { query: { brandSlug, modelSlug } },
        }),
    );
  }

  /** Đường dẫn các CarModel Published cho sitemap (Req 6.5). */
  @Get('sitemap')
  async sitemap(@Req() req: PublicRequest) {
    return unwrap(
      await this.core
        .for({ correlationId: req.correlationId ?? 'unknown' })
        .GET('/api/catalog/public/sitemap'),
    );
  }
}