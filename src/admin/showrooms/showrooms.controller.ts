import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AdminRequest,
  RequireAnyPermission,
  RequirePermission,
} from '../../auth/jwt-auth.guard.js';
import { ParseGuidPipe } from '../../common/parse-guid.pipe.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { RevalidateAfter } from '../../revalidate/revalidate.interceptor.js';
import { CatalogProxy, pick } from '../catalog/catalog-proxy.js';

const LIST_QUERY = ['keyword', 'status', 'province', 'page', 'pageSize'] as const;

/**
 * Proxy quản trị Showroom → Core_API `/api/showrooms`. Giữ nguyên status và body của Core.
 * Đọc: `Showrooms.Manage` HOẶC `Leads.View` (SalesStaff xem danh sách để lọc Lead); ghi: `Showrooms.Manage`.
 * Core_API kiểm quyền lần cuối. Mutation thành công kích hoạt revalidation tag `showrooms` (ADR-010).
 */
@ApiTags('Admin showrooms')
@ApiBearerAuth(BEARER_SECURITY)
@RevalidateAfter('showrooms')
@Controller('api/admin/showrooms')
export class AdminShowroomsController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get()
  @RequireAnyPermission('Showrooms.Manage', 'Leads.View')
  async list(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/showrooms', {
        params: { query: pick(query, LIST_QUERY) as never },
      }),
    );
  }

  @Get(':id')
  @RequireAnyPermission('Showrooms.Manage', 'Leads.View')
  async get(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/showrooms/{id}', {
        params: { path: { id } },
      }),
    );
  }

  @Post()
  @HttpCode(200) // giữ nguyên status của Core_API
  @RequirePermission('Showrooms.Manage')
  async create(@Req() req: AdminRequest, @Body() body: unknown) {
    return unwrap(
      await this.proxy
        .for(req)
        .POST('/api/showrooms', { body: body as never }),
    );
  }

  @Put(':id')
  @RequirePermission('Showrooms.Manage')
  async update(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).PUT('/api/showrooms/{id}', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('Showrooms.Manage')
  async status(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/showrooms/{id}/status', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }
}