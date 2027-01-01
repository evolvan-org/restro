-- CreateEnum
CREATE TYPE "SubscriptionPaymentKind" AS ENUM ('NEW', 'RENEWAL', 'UPGRADE');

-- CreateEnum
CREATE TYPE "SubscriptionPaymentStatus" AS ENUM ('CREATED', 'CAPTURED', 'FAILED');

-- AlterEnum
ALTER TYPE "NotificationEntity" ADD VALUE 'subscription';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'subscription.expiring';

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "kind" "SubscriptionPaymentKind" NOT NULL,
    "status" "SubscriptionPaymentStatus" NOT NULL DEFAULT 'CREATED',
    "price_paise" INTEGER NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "gst_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "credit_paise" INTEGER NOT NULL DEFAULT 0,
    "provider" VARCHAR(20) NOT NULL,
    "gateway_order_id" VARCHAR(100) NOT NULL,
    "gateway_payment_id" VARCHAR(100),
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "captured_at" TIMESTAMPTZ(6),
    "applied_at" TIMESTAMPTZ(6),

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_reminders" (
    "restaurant_id" UUID NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "days_before" INTEGER NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_reminders_pkey" PRIMARY KEY ("restaurant_id","period_end","days_before")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_gateway_order_id_key" ON "subscription_payments"("gateway_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_gateway_payment_id_key" ON "subscription_payments"("gateway_payment_id");

-- CreateIndex
CREATE INDEX "subscription_payments_restaurant_id_created_at_idx" ON "subscription_payments"("restaurant_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_status_created_at_idx" ON "subscription_payments"("status", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_package_id_idx" ON "subscription_payments"("package_id");

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_reminders" ADD CONSTRAINT "subscription_reminders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

