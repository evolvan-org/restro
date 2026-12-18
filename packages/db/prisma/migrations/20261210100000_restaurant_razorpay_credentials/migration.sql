-- DropIndex
DROP INDEX "payment_gateway_webhook_events_transaction_id_idx";

-- AlterTable
ALTER TABLE "payment_gateway_transactions" ADD COLUMN     "razorpay_credential_id" UUID;

-- AlterTable
ALTER TABLE "payment_gateway_webhook_events" DROP CONSTRAINT "payment_gateway_webhook_events_pkey",
ADD CONSTRAINT "payment_gateway_webhook_events_pkey" PRIMARY KEY ("transaction_id", "id");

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

-- Only one credential version can be current for a restaurant.
CREATE UNIQUE INDEX "restaurant_razorpay_credentials_current_key"
ON "restaurant_razorpay_credentials"("restaurant_id") WHERE "is_current";

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_restaurant_id_razorpay_credent_idx" ON "payment_gateway_transactions"("restaurant_id", "razorpay_credential_id");

-- AddForeignKey
ALTER TABLE "restaurant_razorpay_credentials" ADD CONSTRAINT "restaurant_razorpay_credentials_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_restaurant_id_razorpay_creden_fkey" FOREIGN KEY ("restaurant_id", "razorpay_credential_id") REFERENCES "restaurant_razorpay_credentials"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

