import {
  Controller,
  Header,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { CoreApiClient, unwrap } from '../core-api/core-api.client.js';
import {
  JOB_TRIGGER_TOKEN_VARIABLE,
  bearerToken,
  jobTokenMatches,
} from './job-token.js';

type JobRequest = Request & { correlationId?: string };

/** Job nền cron được phép gọi; tên khác (kể cả token đúng) → 404. */
export const JOB_NAMES = ['analytics-aggregate', 'analytics-retention'] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** Timeout rộng hơn mặc định: lần aggregate đầu tính tới 90 ngày và Core_API free có thể đang ngủ; cron gọi `--max-time 120`. */
export const JOB_CORE_TIMEOUT_MS = 100_000;

/**
 * Cổng cho cron (ADR-009): `POST /internal/jobs/:name` với Bearer `JOB_TRIGGER_TOKEN`, ký Service_Credential `scope=jobs` rồi chuyển sang Core_API.
 * Thiếu/sai token, thiếu cấu hình hoặc tên job lạ đều trả 404 để không lộ endpoint.
 */
@ApiExcludeController()
@Controller('internal/jobs')
export class JobsController {
  private readonly logger = new Logger(JobsController.name);

  constructor(
    private readonly core: CoreApiClient,
    private readonly config: ConfigService,
  ) {}

  @Post(':name')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async run(
    @Param('name') name: string,
    @Headers('authorization') authorization: string | undefined,
    @Req() req: JobRequest,
  ): Promise<unknown> {
    const expected = this.config.get<string>(JOB_TRIGGER_TOKEN_VARIABLE);
    if (!expected) {
      this.logger.warn(`${JOB_TRIGGER_TOKEN_VARIABLE} chưa cấu hình, từ chối job.`);
      throw new NotFoundException();
    }
    if (!jobTokenMatches(bearerToken(authorization), expected)) {
      throw new NotFoundException();
    }
    if (!(JOB_NAMES as readonly string[]).includes(name)) {
      throw new NotFoundException();
    }

    const correlationId = req.correlationId ?? 'unknown';
    const client = this.core.for({
      correlationId,
      scope: 'jobs',
      timeoutMs: JOB_CORE_TIMEOUT_MS,
    });
    const result =
      name === 'analytics-aggregate'
        ? await client.POST('/api/jobs/analytics-aggregate')
        : await client.POST('/api/jobs/analytics-retention');
    const body = unwrap(result);
    this.logger.log(`Job ${name} xong (cid=${correlationId}).`);
    return body;
  }
}
