import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { ParseGuidPipe } from '../../common/parse-guid.pipe.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { CatalogProxy } from '../catalog/catalog-proxy.js';

/** Showroom_Scope của Admin_User → Core_API `/api/app/admin-users/{id}/showrooms` (Req 11.5, 11.6). Cần `Users.Manage`; PUT thay thế toàn bộ scope. */
@ApiTags('Admin users')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/users/:id/showrooms')
export class AdminUserShowroomsController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get()
  @RequirePermission('Users.Manage')
  async get(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/app/admin-users/{id}/showrooms', {
        params: { path: { id } },
      }),
    );
  }

  @Put()
  @RequirePermission('Users.Manage')
  async replace(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).PUT('/api/app/admin-users/{id}/showrooms', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }
}