import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { CatalogProxy, pick } from '../catalog/catalog-proxy.js';

const DASHBOARD_QUERY = [
  'from',
  'to',
  'granularity',
  'showroomId',
  'carModelId',
] as const;

/**
 * Dashboard analytics → Core_API `GET /api/analytics/dashboard` (Req 20). Cần `Analytics.View`: thiếu thì 403 ngay tại BFF,
 * không gọi Core và không kèm dữ liệu (Req 20.12). Core áp Showroom_Scope của user, kiểm khoảng 1–366 ngày (400 theo
 * trường) và trả số liệu từ Daily_Aggregate. Core không phản hồi trong 10 giây (CORE_API_TIMEOUT_MS) thì lỗi 504 `CoreTimeout`
 * (Core lỗi/không tới được: 503 `CoreUnavailable`) như mọi route quản trị, để portal hiện trạng thái lỗi có nút thử lại (Req 20.14).
 */
@ApiTags('Admin analytics')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/analytics')
export class AdminAnalyticsController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get('dashboard')
  @RequirePermission('Analytics.View')
  async dashboard(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/analytics/dashboard', {
        params: { query: pick(query, DASHBOARD_QUERY) as never },
      }),
    );
  }
}
