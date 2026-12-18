-- CreateEnum
CREATE TYPE "RazorpayPaymentMode" AS ENUM ('OWN_ACCOUNT', 'ROUTE');

-- CreateEnum
CREATE TYPE "RazorpayRouteAccountSource" AS ENUM ('LINKED', 'ONBOARDED');

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "razorpay_payment_mode" "RazorpayPaymentMode" NOT NULL DEFAULT 'OWN_ACCOUNT';

-- AlterTable
ALTER TABLE "payment_gateway_transactions" ADD COLUMN     "platform_fee_amount" DECIMAL(12,2),
ADD COLUMN     "route_account_id" VARCHAR(100),
ADD COLUMN     "route_transfer_amount" DECIMAL(12,2),
ADD COLUMN     "route_transfer_id" VARCHAR(100),
ADD COLUMN     "route_transfer_status" VARCHAR(30);

-- CreateTable
CREATE TABLE "restaurant_razorpay_route_accounts" (
    "restaurant_id" UUID NOT NULL,
    "account_id" VARCHAR(100) NOT NULL,
    "source" "RazorpayRouteAccountSource" NOT NULL,
    "stakeholder_id" VARCHAR(100),
    "product_id" VARCHAR(100),
    "activation_status" VARCHAR(32),
    "requirements" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restaurant_razorpay_route_accounts_pkey" PRIMARY KEY ("restaurant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_razorpay_route_accounts_account_id_key" ON "restaurant_razorpay_route_accounts"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_transactions_route_transfer_id_key" ON "payment_gateway_transactions"("route_transfer_id");

-- AddForeignKey
ALTER TABLE "restaurant_razorpay_route_accounts" ADD CONSTRAINT "restaurant_razorpay_route_accounts_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

