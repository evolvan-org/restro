-- CreateEnum
CREATE TYPE "SubscriptionMandateStatus" AS ENUM ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED');

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE 'PAYMENT_REFUNDED';

-- AlterTable
ALTER TABLE "restaurant_subscriptions" ADD COLUMN     "grace_until" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "mandate_id" UUID,
ADD COLUMN     "refunded_at" TIMESTAMPTZ(6),
ALTER COLUMN "gateway_order_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "razorpay_plans" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "key_id" VARCHAR(100) NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "gateway_plan_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "razorpay_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mandates" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "status" "SubscriptionMandateStatus" NOT NULL DEFAULT 'CREATED',
    "price_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "gateway_subscription_id" VARCHAR(100) NOT NULL,
    "start_at" TIMESTAMPTZ(6),
    "gateway_cancelled_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "base_status" "SubscriptionStatus" NOT NULL,
    "base_package_id" UUID NOT NULL,
    "base_price_paise" INTEGER,
    "base_period_end" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscription_mandates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "razorpay_plans_gateway_plan_id_key" ON "razorpay_plans"("gateway_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "razorpay_plans_package_id_key_id_total_paise_key" ON "razorpay_plans"("package_id", "key_id", "total_paise");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_mandates_gateway_subscription_id_key" ON "subscription_mandates"("gateway_subscription_id");

-- CreateIndex
CREATE INDEX "subscription_mandates_restaurant_id_status_idx" ON "subscription_mandates"("restaurant_id", "status");

-- CreateIndex
CREATE INDEX "subscription_mandates_status_created_at_idx" ON "subscription_mandates"("status", "created_at");

-- CreateIndex
CREATE INDEX "subscription_mandates_package_id_idx" ON "subscription_mandates"("package_id");

-- CreateIndex
CREATE INDEX "subscription_payments_mandate_id_idx" ON "subscription_payments"("mandate_id");

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_mandate_id_fkey" FOREIGN KEY ("mandate_id") REFERENCES "subscription_mandates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "razorpay_plans" ADD CONSTRAINT "razorpay_plans_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mandates" ADD CONSTRAINT "subscription_mandates_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mandates" ADD CONSTRAINT "subscription_mandates_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- At most one live auto-debit mandate per restaurant (Prisma can't express a partial unique index).
CREATE UNIQUE INDEX "subscription_mandates_one_live_per_restaurant" ON "subscription_mandates"("restaurant_id") WHERE "status" IN ('AUTHENTICATED', 'ACTIVE', 'PENDING');
