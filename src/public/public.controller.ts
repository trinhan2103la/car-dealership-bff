import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { unwrap } from '../core-api/core-api.client.js';
import { CoreApiClient } from '../core-api/core-api.client.js';
import { projectPublicSettings } from './public-settings.js';

type PublicRequest = Request & { correlationId?: string };

/**
 * Endpoint công khai cho Public_Website (ẩn danh, không cần đăng nhập). Gọi Core_API bằng Service_Credential scope `bff`
 * KHÔNG kèm Admin_User. Chỉ dữ liệu công khai: Showroom Active và các khóa Website_Setting công khai (Req 4.1, 16.9).
 */
@ApiTags('Public')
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
}