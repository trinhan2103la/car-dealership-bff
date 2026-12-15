import { Module } from '@nestjs/common';
import { CoreApiModule } from '../core-api/core-api.module.js';
import { PublicController } from './public.controller.js';

/** Endpoint công khai (không Bearer). Mọi dữ liệu đi qua Core_API; BFF chỉ lọc lại khóa công khai. */
@Module({
  imports: [CoreApiModule],
  controllers: [PublicController],
})
export class PublicModule {}