import { Module } from '@nestjs/common';
import { CoreApiModule } from '../core-api/core-api.module.js';
import { AdminBrandsController } from './catalog/brands.controller.js';
import { AdminCarModelsController } from './catalog/car-models.controller.js';
import { CatalogProxy } from './catalog/catalog-proxy.js';
import { AdminVariantsController } from './catalog/variants.controller.js';
import { ImageProcessor } from './images/image-processor.js';
import { AdminImagesController } from './images/images.controller.js';
import { AdminSettingsController } from './settings/settings.controller.js';
import { AdminShowroomsController } from './showrooms/showrooms.controller.js';
import { AdminUserShowroomsController } from './showrooms/user-showrooms.controller.js';

/** Endpoint quản trị (Bearer + Permission). Core_API kiểm quyền lần cuối, BFF chỉ chặn sớm. */
@Module({
  imports: [CoreApiModule],
  controllers: [
    AdminBrandsController,
    AdminCarModelsController,
    AdminVariantsController,
    AdminImagesController,
    AdminShowroomsController,
    AdminUserShowroomsController,
    AdminSettingsController,
  ],
  providers: [CatalogProxy, ImageProcessor],
})
export class AdminModule {}
