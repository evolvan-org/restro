BEGIN;

-- Route was tested locally without saved destinations or transactions. Stop
-- before dropping setup data if this migration is used on a database that has it.
LOCK TABLE "restaurants", "restaurant_razorpay_onboarding", "payment_gateway_transactions" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "restaurants" WHERE "razorpay_route_account_id" IS NOT NULL)
        OR EXISTS (SELECT 1 FROM "restaurant_razorpay_onboarding")
        OR EXISTS (SELECT 1 FROM "payment_gateway_transactions" WHERE "razorpay_route_account_id" IS NOT NULL) THEN
        RAISE EXCEPTION 'Reconcile and retain existing Route records before switching payment integrations';
    END IF;
    IF EXISTS (SELECT 1 FROM "payment_gateway_transactions" WHERE "provider" = 'razorpay' AND "status" IN ('CREATED', 'FAILED')) THEN
        RAISE EXCEPTION 'Reconcile outstanding Razorpay payments before switching payment integrations';
    END IF;
END $$;

-- DropForeignKey
ALTER TABLE "restaurant_razorpay_onboarding" DROP CONSTRAINT "restaurant_razorpay_onboarding_restaurant_id_fkey";

-- DropIndex
DROP INDEX "restaurants_razorpay_route_account_id_key";

-- AlterTable
ALTER TABLE "restaurants" DROP COLUMN "razorpay_route_account_id";

-- AlterTable
ALTER TABLE "payment_gateway_transactions" DROP COLUMN "razorpay_route_account_id",
ADD COLUMN     "razorpay_credential_id" UUID;

-- DropTable
DROP TABLE "restaurant_razorpay_onboarding";

-- CreateTable
CREATE TABLE "restaurant_razorpay_credentials" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "key_id" VARCHAR(100) NOT NULL,
    "encrypted_secrets" TEXT NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "restaurant_razorpay_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_razorpay_credentials_restaurant_id_id_key" ON "restaurant_razorpay_credentials"("restaurant_id", "id");

-- Keep one current credential version per restaurant.
CREATE UNIQUE INDEX "restaurant_razorpay_credentials_current_key"
ON "restaurant_razorpay_credentials"("restaurant_id") WHERE "is_current";

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_restaurant_id_razorpay_credent_idx" ON "payment_gateway_transactions"("restaurant_id", "razorpay_credential_id");

-- AddForeignKey
ALTER TABLE "restaurant_razorpay_credentials" ADD CONSTRAINT "restaurant_razorpay_credentials_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_restaurant_id_razorpay_creden_fkey" FOREIGN KEY ("restaurant_id", "razorpay_credential_id") REFERENCES "restaurant_razorpay_credentials"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
