import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { CatalogProxy, pick } from '../catalog/catalog-proxy.js';

const QUERY = [
  'actorId',
  'entityType',
  'entityId',
  'action',
  'from',
  'to',
  'page',
  'pageSize',
] as const;

/** Audit_Log chỉ đọc → Core_API `/api/app/audit-entries` (Req 17.6–17.8). Cần `AuditLog.View`. Không có route sửa/xóa. */
@ApiTags('Admin audit')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/audit-logs')
export class AdminAuditController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get()
  @RequirePermission('AuditLog.View')
  async list(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/app/audit-entries', {
        params: { query: pick(query, QUERY) as never },
      }),
    );
  }
}