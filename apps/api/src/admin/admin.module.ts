import { Module } from '@nestjs/common';

import { DatabaseModule } from '../common/database/database.module';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { AdminAuditRepository } from './audit/admin-audit.repository';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminAuthRepository } from './auth/admin-auth.repository';
import { AdminAuthService } from './auth/admin-auth.service';
import { AdminJwtGuard } from './auth/admin-jwt.guard';
import { AdminRoleGuard } from './auth/admin-role.guard';
import { AdminPackagesController } from './packages/admin-packages.controller';
import { AdminPackagesRepository } from './packages/admin-packages.repository';
import { AdminPackagesService } from './packages/admin-packages.service';
import { AdminRefundsController } from './refunds/admin-refunds.controller';
import { AdminRefundsRepository } from './refunds/admin-refunds.repository';
import { AdminRefundsService } from './refunds/admin-refunds.service';
import { AdminRestaurantsController } from './restaurants/admin-restaurants.controller';
import { AdminRestaurantsRepository } from './restaurants/admin-restaurants.repository';
import { AdminRestaurantsService } from './restaurants/admin-restaurants.service';
import { AdminSubscriptionsController } from './subscriptions/admin-subscriptions.controller';
import { AdminSubscriptionsRepository } from './subscriptions/admin-subscriptions.repository';
import { AdminSubscriptionsService } from './subscriptions/admin-subscriptions.service';

/**
 * Master Admin API (REST-168) for the Restro team. The one area that reads across restaurants, so
 * it has its own accounts, token and guards, and none of the restaurant ones.
 */
@Module({
  imports: [DatabaseModule, EntitlementsModule, RateLimitModule],
  controllers: [
    AdminAuthController,
    AdminRestaurantsController,
    AdminPackagesController,
    AdminRefundsController,
    AdminSubscriptionsController,
  ],
  providers: [
    AdminAuditRepository,
    AdminAuthRepository,
    AdminAuthService,
    AdminJwtGuard,
    AdminRoleGuard,
    AdminPackagesRepository,
    AdminPackagesService,
    AdminRefundsRepository,
    AdminRefundsService,
    AdminRestaurantsRepository,
    AdminRestaurantsService,
    AdminSubscriptionsRepository,
    AdminSubscriptionsService,
  ],
})
export class AdminModule {}
