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
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { ParseGuidPipe } from '../../common/parse-guid.pipe.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { CatalogProxy, pick } from '../catalog/catalog-proxy.js';

const LIST_QUERY = ['keyword', 'isActive', 'role', 'page', 'pageSize'] as const;

/**
 * Quản trị Admin_User → Core_API `/api/app/admin-users` (Req 15.5, 15.6). Cần `Users.Manage`. Giữ nguyên status và body
 * của Core: 400 lỗi theo trường, 404, 409 (trùng email, lệch phiên bản), 422 (SuperAdmin cuối cùng).
 */
@ApiTags('Admin users')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/users')
export class AdminUsersController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get()
  @RequirePermission('Users.Manage')
  async list(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/app/admin-users', {
        params: { query: pick(query, LIST_QUERY) as never },
      }),
    );
  }

  @Get(':id')
  @RequirePermission('Users.Manage')
  async get(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/app/admin-users/{id}', {
        params: { path: { id } },
      }),
    );
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('Users.Manage')
  async create(@Req() req: AdminRequest, @Body() body: unknown) {
    return unwrap(
      await this.proxy
        .for(req)
        .POST('/api/app/admin-users', { body: body as never }),
    );
  }

  @Put(':id')
  @RequirePermission('Users.Manage')
  async update(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).PUT('/api/app/admin-users/{id}', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }

  @Put(':id/roles')
  @RequirePermission('Users.Manage')
  async replaceRoles(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).PUT('/api/app/admin-users/{id}/roles', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermission('Users.Manage')
  async deactivate(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/app/admin-users/{id}/deactivate', {
        params: { path: { id } },
      }),
    );
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermission('Users.Manage')
  async activate(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/app/admin-users/{id}/activate', {
        params: { path: { id } },
      }),
    );
  }
}

/** Ma trận Role × Permission (4 × 9), chỉ đọc (Req 15.12). Cần `Users.Manage`. */
@ApiTags('Admin users')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/roles')
export class AdminRolesController {
  constructor(private readonly proxy: CatalogProxy) {}

  @Get('matrix')
  @RequirePermission('Users.Manage')
  async matrix(@Req() req: AdminRequest) {
    return unwrap(
      await this.proxy.for(req).GET('/api/app/roles/matrix', {}),
    );
  }
}