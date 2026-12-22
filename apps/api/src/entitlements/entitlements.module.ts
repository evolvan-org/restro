import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { EntitlementsController } from './entitlements.controller';
import { EntitlementsRepository } from './entitlements.repository';
import { EntitlementsService } from './entitlements.service';

/**
 * Restaurant feature checks outside `FeatureGuard`, the package snapshot writer and the public
 * package list (`GET /packages`).
 */
@Module({
  // AuthorizationModule supplies JwtAuthGuard's ActorRepository for GET /packages.
  imports: [DatabaseModule, AuthorizationModule],
  controllers: [EntitlementsController],
  providers: [EntitlementsService, EntitlementsRepository],
  exports: [EntitlementsService, EntitlementsRepository],
})
export class EntitlementsModule {}
