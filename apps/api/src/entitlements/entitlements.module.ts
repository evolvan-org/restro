import { Module } from '@nestjs/common';

import { DatabaseModule } from '../common/database/database.module';
import { EntitlementsRepository } from './entitlements.repository';
import { EntitlementsService } from './entitlements.service';

/** Restaurant feature checks outside `FeatureGuard`, and the package snapshot writer. */
@Module({
  imports: [DatabaseModule],
  providers: [EntitlementsService, EntitlementsRepository],
  exports: [EntitlementsService, EntitlementsRepository],
})
export class EntitlementsModule {}
