-- CreateEnum
CREATE TYPE "PaymentGatewayStatus" AS ENUM ('CREATED', 'CAPTURED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentGatewaySource" AS ENUM ('QR_GUEST', 'STAFF_POS');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'RAZORPAY';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "tip_breakdown" JSONB,
ALTER COLUMN "recorded_by_user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "qr_bill_shares" ADD COLUMN     "tip_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tip_recipient_user_id" UUID;

-- CreateTable
CREATE TABLE "payment_gateway_transactions" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "qr_session_id" UUID,
    "qr_share_id" UUID,
    "razorpay_order_id" VARCHAR(100),
    "razorpay_payment_link_id" VARCHAR(100),
    "razorpay_payment_id" VARCHAR(100),
    "payment_link_url" TEXT,
    "base_amount" DECIMAL(12,2) NOT NULL,
    "tip_amount" DECIMAL(12,2) NOT NULL,
    "tip_recipient_user_id" UUID,
    "tip_recipient_name" TEXT,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "PaymentGatewayStatus" NOT NULL DEFAULT 'CREATED',
    "source" "PaymentGatewaySource" NOT NULL,
    "provider" VARCHAR(10) NOT NULL,
    "method" VARCHAR(30),
    "failure_reason" VARCHAR(500),
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "captured_at" TIMESTAMPTZ(6),

    CONSTRAINT "payment_gateway_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_gateway_webhook_events" (
    "id" VARCHAR(255) NOT NULL,
    "transaction_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_gateway_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_transactions_razorpay_order_id_key" ON "payment_gateway_transactions"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_transactions_razorpay_payment_link_id_key" ON "payment_gateway_transactions"("razorpay_payment_link_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_transactions_razorpay_payment_id_key" ON "payment_gateway_transactions"("razorpay_payment_id");

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_restaurant_id_bill_id_status_idx" ON "payment_gateway_transactions"("restaurant_id", "bill_id", "status");

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_qr_share_id_status_idx" ON "payment_gateway_transactions"("qr_share_id", "status");

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_qr_session_id_idx" ON "payment_gateway_transactions"("qr_session_id");

-- CreateIndex
CREATE INDEX "payment_gateway_transactions_tip_recipient_user_id_idx" ON "payment_gateway_transactions"("tip_recipient_user_id");

-- CreateIndex
CREATE INDEX "payment_gateway_webhook_events_transaction_id_idx" ON "payment_gateway_webhook_events"("transaction_id");

-- CreateIndex
CREATE INDEX "qr_bill_shares_tip_recipient_user_id_idx" ON "qr_bill_shares"("tip_recipient_user_id");

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_qr_share_id_fkey" FOREIGN KEY ("qr_share_id") REFERENCES "qr_bill_shares"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_qr_session_id_fkey" FOREIGN KEY ("qr_session_id") REFERENCES "qr_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_transactions" ADD CONSTRAINT "payment_gateway_transactions_tip_recipient_user_id_fkey" FOREIGN KEY ("tip_recipient_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_webhook_events" ADD CONSTRAINT "payment_gateway_webhook_events_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_gateway_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_bill_shares" ADD CONSTRAINT "qr_bill_shares_tip_recipient_user_id_fkey" FOREIGN KEY ("tip_recipient_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

