-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "base_package_id" UUID,
ADD COLUMN     "base_period_end" TIMESTAMPTZ(6),
ADD COLUMN     "base_price_paise" INTEGER,
ADD COLUMN     "base_status" "SubscriptionStatus",
ADD COLUMN     "refund_due_at" TIMESTAMPTZ(6);
