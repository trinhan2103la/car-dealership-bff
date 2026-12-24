import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminRequest, RequirePermission } from '../../auth/jwt-auth.guard.js';
import { ParseGuidPipe } from '../../common/parse-guid.pipe.js';
import { unwrap } from '../../core-api/core-api.client.js';
import { BEARER_SECURITY } from '../../docs/swagger.js';
import { CatalogProxy, pick } from '../catalog/catalog-proxy.js';
const LEAD_QUERY = [
  'type',
  'status',
  'showroomId',
  'carModelId',
  'from',
  'to',
  'isPossibleDuplicate',
  'page',
  'pageSize',
] as const;
const TEST_DRIVE_QUERY = [
  'status',
  'showroomId',
  'carModelId',
  'from',
  'to',
  'page',
  'pageSize',
] as const;
/**
 * Lead quản trị → Core_API `/api/leads` (Req 12). Đọc cần `Leads.View`, đổi trạng thái và ghi chú cần `Leads.Manage`. Giữ
 * nguyên status và body của Core: 400 theo trường, 404 (kể cả ngoài Showroom_Scope), 409 (lệch phiên bản), 422 (chuyển
 * trạng thái không hợp lệ). Body chuyển trạng thái `{to, reason, concurrencyStamp}` đi thẳng sang Core.
 */
@ApiTags('Admin leads')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/leads')
export class AdminLeadsController {
  constructor(private readonly proxy: CatalogProxy) {}
  @Get()
  @RequirePermission('Leads.View')
  async list(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/leads', {
        params: { query: pick(query, LEAD_QUERY) as never },
      }),
    );
  }
  @Get(':id')
  @RequirePermission('Leads.View')
  async get(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/leads/{id}', {
        params: { path: { id } },
      }),
    );
  }
  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission('Leads.Manage')
  async transition(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/leads/{id}/transitions', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }
  @Post(':id/notes')
  @HttpCode(200)
  @RequirePermission('Leads.Manage')
  async addNote(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/leads/{id}/notes', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }
}
/**
 * Lịch lái thử quản trị → Core_API `/api/leads/test-drives` (Req 13). Đọc cần `Leads.View`, chuyển trạng thái cần
 * `Leads.Manage`. Body `{to, confirmedSlotAt, reason, cancelSource, concurrencyStamp}` đi thẳng sang Core.
 */
@ApiTags('Admin test drives')
@ApiBearerAuth(BEARER_SECURITY)
@Controller('api/admin/test-drives')
export class AdminTestDrivesController {
  constructor(private readonly proxy: CatalogProxy) {}
  @Get()
  @RequirePermission('Leads.View')
  async list(
    @Req() req: AdminRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/leads/test-drives', {
        params: { query: pick(query, TEST_DRIVE_QUERY) as never },
      }),
    );
  }
  @Get(':id')
  @RequirePermission('Leads.View')
  async get(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
  ) {
    return unwrap(
      await this.proxy.for(req).GET('/api/leads/test-drives/{id}', {
        params: { path: { id } },
      }),
    );
  }
  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission('Leads.Manage')
  async transition(
    @Req() req: AdminRequest,
    @Param('id', new ParseGuidPipe()) id: string,
    @Body() body: unknown,
  ) {
    return unwrap(
      await this.proxy.for(req).POST('/api/leads/test-drives/{id}/transitions', {
        params: { path: { id } },
        body: body as never,
      }),
    );
  }
}
