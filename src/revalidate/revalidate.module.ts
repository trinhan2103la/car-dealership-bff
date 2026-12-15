import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { RevalidateInterceptor } from './revalidate.interceptor.js';
import { RevalidateService } from './revalidate.service.js';

/**
 * Revalidation sau mutation (ADR-010). Interceptor đăng ký toàn cục nhưng chỉ tác động tới controller/route có
 * `@RevalidateAfter(...)`.
 */
@Global()
@Module({
  providers: [
    RevalidateService,
    { provide: APP_INTERCEPTOR, useClass: RevalidateInterceptor },
  ],
  exports: [RevalidateService],
})
export class RevalidateModule {}