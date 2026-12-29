import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { RevalidateAfter } from '../../revalidate/revalidate.interceptor.js';
import { CatalogProxy } from '../catalog/catalog-proxy.js';

/**
 * Website_Setting → Core_API `/api/settings/site` (Req 16). Cần `Settings.Manage`. PUT chuyển nguyên body để Core validate; BFF không lọc khóa.
 * Lưu xong revalidate tag `settings` và `home` (ADR-010).
 */
@ApiTags('Admin settings')
@ApiBearerAuth(BEARER_SECURITY)
@RevalidateAfter('settings')
@Controller('api/admin/settings')
export class AdminSettingsController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get()
  @RequirePermission('Settings.Manage')
  async get(@Req() req: AdminRequest) {
    return unwrap(await this.proxy.for(req).GET('/api/settings/site'));
  }

  @Put()
  @RequirePermission('Settings.Manage')
  async update(@Req() req: AdminRequest, @Body() body: unknown) {
    return unwrap(
      await this.proxy
        .for(req)
        .PUT('/api/settings/site', { body: body as never }),
    );
  }
}