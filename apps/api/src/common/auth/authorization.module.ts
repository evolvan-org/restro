import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { ActorRepository } from './actor.repository';
import { FeatureGuard } from './feature.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import { VerifiedEmailGuard } from './verified-email.guard';

/** Import in any feature module whose controllers use `@UseGuards(JwtAuthGuard, PermissionsGuard)` (and `FeatureGuard`). */
@Module({
  imports: [DatabaseModule],
  providers: [ActorRepository, JwtAuthGuard, PermissionsGuard, FeatureGuard, VerifiedEmailGuard],
  exports: [ActorRepository, JwtAuthGuard, PermissionsGuard, FeatureGuard, VerifiedEmailGuard],
})
export class AuthorizationModule {}
