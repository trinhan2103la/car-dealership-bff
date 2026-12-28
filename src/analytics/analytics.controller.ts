import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiAcceptedResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RefreshCookie } from '../auth/refresh-cookie.js';
import { AnalyticsCollectorService } from './analytics-collector.service.js';

type CollectorRequest = Request & { correlationId?: string };

/**
 * Nhận batch Analytics_Event từ Public_Website (ẩn danh, qua rewrite `/api/*`). LUÔN trả 202 không body, kể cả khi event bị
 * loại: không để client biết lý do loại (Req 18.5). Việc lọc/gửi Core_API chạy sau khi đã trả lời.
 */
@ApiTags('Public analytics')
@ApiAcceptedResponse({ description: 'Đã nhận (không nói event có được giữ hay không).' })
@Controller('api/public/events')
export class AnalyticsController {
  constructor(
    private readonly collector: AnalyticsCollectorService,
    private readonly adminCookie: RefreshCookie,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  receive(@Req() req: CollectorRequest, @Body() body: unknown): void {
    void this.collector.collect(body, {
      userAgent: req.headers['user-agent'],
      adminSession: this.adminCookie.read(req) !== undefined,
      ip: req.ip ?? req.socket?.remoteAddress,
      correlationId: req.correlationId ?? 'unknown',
    });
  }
}
