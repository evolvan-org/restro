import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AdminModule } from './admin/admin.module';
import { AiModule } from './ai/ai.module';
import { AssistantModule } from './assistant/assistant.module';
import { AuthModule } from './auth/auth.module';
import { BillsModule } from './bills/bills.module';
import { validateEnv } from './config/env.validation';
import { DashboardModule } from './dashboard/dashboard.module';
import { DayClosingModule } from './day-closing/day-closing.module';
import { DemoRequestsModule } from './demo-requests/demo-requests.module';
import { EntitlementsModule } from './entitlements/entitlements.module';
import { GuestStatisticsModule } from './guest-statistics/guest-statistics.module';
import { LossModule } from './loss/loss.module';
import { MenuModule } from './menu/menu.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { OperatingTasksModule } from './operating-tasks/operating-tasks.module';
import { OrdersModule } from './orders/orders.module';
import { QrOrderingModule } from './qr-ordering/qr-ordering.module';
import { ReportsModule } from './reports/reports.module';
import { ReservationsModule } from './reservations/reservations.module';
import { RestaurantModule } from './restaurant/restaurant.module';
import { RolesModule } from './roles/roles.module';
import { StatusModule } from './status/status.module';
import { StockModule } from './stock/stock.module';
import { StockCountsModule } from './stock-counts/stock-counts.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { TableModule } from './table/table.module';
import { TableMovesModule } from './table-moves/table-moves.module';
import { ThermalPrintingModule } from './thermal-printing/thermal-printing.module';
import { UsersModule } from './users/users.module';
import { VoidsModule } from './voids/voids.module';
import { WasteModule } from './waste/waste.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Prefer an API-local .env, fall back to the monorepo root .env.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    StatusModule,
    AuthModule,
    DashboardModule,
    ReportsModule,
    GuestStatisticsModule,
    UsersModule,
    RolesModule,
    RestaurantModule,
    TableModule,
    TableMovesModule,
    MenuModule,
    NotificationsModule,
    OrdersModule,
    OperatingTasksModule,
    BillsModule,
    DayClosingModule,
    ThermalPrintingModule,
    StockModule,
    WasteModule,
    VoidsModule,
    LossModule,
    StockCountsModule,
    ReservationsModule,
    OnboardingModule,
    AiModule,
    AssistantModule,
    QrOrderingModule,
    DemoRequestsModule,
    EntitlementsModule,
    SubscriptionsModule,
    AdminModule,
  ],
})
export class AppModule {}
