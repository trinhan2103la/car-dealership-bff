import {
  Body,
  Controller,
  Header,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { LeadsThrottlerGuard } from '../common/rate-limit/leads-throttler.js';
import { LeadsPublicService } from './leads-public.service.js';
type PublicRequest = Request & { correlationId?: string };
/**
 * Gửi Lead từ Public_Website (ẩn danh): tư vấn, đăng ký lái thử, liên hệ showroom (Req 5). Một bucket rate limit theo IP
 * cho cả 3 endpoint ({@link LeadsThrottlerGuard}); validate ở BFF rồi Core_API kiểm lại. Thành công trả `{ referenceCode }`.
 */
@ApiTags('Public leads')
@ApiCreatedResponse({ description: 'Đã nhận, kèm mã tham chiếu.' })
@ApiBadRequestResponse({ description: 'ProblemDetails, `errors.{field}` cho từng trường sai.' })
@ApiTooManyRequestsResponse({ description: 'Quá 5 lần / 10 phút / IP, kèm Retry-After.' })
@UseGuards(LeadsThrottlerGuard)
@Controller('api/public/leads')
export class LeadsPublicController {
  constructor(private readonly leads: LeadsPublicService) {}
  @Post('consultation')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  consultation(@Req() req: PublicRequest, @Body() body: unknown) {
    return this.leads.submit('consultation', body, req.correlationId);
  }
  @Post('test-drive')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  testDrive(@Req() req: PublicRequest, @Body() body: unknown) {
    return this.leads.submit('test-drive', body, req.correlationId);
  }
  @Post('showroom-contact')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  showroomContact(@Req() req: PublicRequest, @Body() body: unknown) {
    return this.leads.submit('showroom-contact', body, req.correlationId);
  }
}
