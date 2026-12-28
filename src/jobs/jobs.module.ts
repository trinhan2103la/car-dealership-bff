import { Module } from '@nestjs/common';
import { CoreApiModule } from '../core-api/core-api.module.js';
import { JobsController } from './jobs.controller.js';

/** Cổng `POST /internal/jobs/:name` cho cron GitHub Actions (ADR-009). */
@Module({
  imports: [CoreApiModule],
  controllers: [JobsController],
})
export class JobsModule {}
