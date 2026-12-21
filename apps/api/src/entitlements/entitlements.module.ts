import { Module } from '@nestjs/common';

import { DatabaseModule } from '../common/database/database.module';
import { EntitlementsController } from './entitlements.controller';
import { EntitlementsRepository } from './entitlements.repository';
import { EntitlementsService } from './entitlements.service';

/**
 * Restaurant feature checks outside `FeatureGuard`, the package snapshot writer and the public
 * package list (`GET /packages`).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [EntitlementsController],
  providers: [EntitlementsService, EntitlementsRepository],
  exports: [EntitlementsService, EntitlementsRepository],
})
export class EntitlementsModule {}
