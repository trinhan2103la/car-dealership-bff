import { Module } from '@nestjs/common';
import { LeadsThrottlerGuard } from '../common/rate-limit/leads-throttler.js';
import { CoreApiModule } from '../core-api/core-api.module.js';
import { LeadsPublicController } from './leads-public.controller.js';
import { LeadsPublicService } from './leads-public.service.js';
/** Gửi Lead công khai (Req 5, 21.4). Không Bearer; rate limit riêng theo IP. */
@Module({
  imports: [CoreApiModule],
  controllers: [LeadsPublicController],
  providers: [LeadsPublicService, LeadsThrottlerGuard],
})
export class LeadsPublicModule {}
