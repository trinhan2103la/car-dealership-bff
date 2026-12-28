import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CoreApiModule } from '../core-api/core-api.module.js';
import { AnalyticsCollectorService } from './analytics-collector.service.js';
import { AnalyticsController } from './analytics.controller.js';
import { EventFilterService } from './event-filter.service.js';

/** Analytics_Collector phía BFF (Req 18.5-18.8): endpoint công khai `POST /api/public/events`. */
@Module({
  imports: [CoreApiModule, AuthModule],
  controllers: [AnalyticsController],
  providers: [EventFilterService, AnalyticsCollectorService],
})
export class AnalyticsModule {}
