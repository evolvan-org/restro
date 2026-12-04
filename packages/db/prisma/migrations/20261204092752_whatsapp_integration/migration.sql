-- CreateEnum
CREATE TYPE "WhatsAppSender" AS ENUM ('RESTRO', 'OWN');

-- CreateEnum
CREATE TYPE "WabaQuality" AS ENUM ('GREEN', 'YELLOW', 'RED');

-- CreateEnum
CREATE TYPE "WabaDisplayNameStatus" AS ENUM ('APPROVED', 'PENDING', 'REJECTED');

-- CreateEnum
CREATE TYPE "WabaTemplateStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WhatsAppMsgStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'NOT_SENT');

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "wa_bill_template_rejection" VARCHAR(500),
ADD COLUMN     "wa_bill_template_status" "WabaTemplateStatus" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "wa_connected_at" TIMESTAMPTZ(6),
ADD COLUMN     "wa_connected_by_user_id" UUID,
ADD COLUMN     "wa_guest_receipts_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "wa_sender_type" "WhatsAppSender" NOT NULL DEFAULT 'RESTRO',
ADD COLUMN     "waba_access_token" TEXT,
ADD COLUMN     "waba_daily_limit" INTEGER,
ADD COLUMN     "waba_display_name" VARCHAR(255),
ADD COLUMN     "waba_display_name_rejection" VARCHAR(500),
ADD COLUMN     "waba_display_name_status" "WabaDisplayNameStatus",
ADD COLUMN     "waba_id" VARCHAR(100),
ADD COLUMN     "waba_number_type" VARCHAR(30),
ADD COLUMN     "waba_phone_number" VARCHAR(30),
ADD COLUMN     "waba_phone_number_id" VARCHAR(100),
ADD COLUMN     "waba_quality" "WabaQuality";

-- CreateTable
CREATE TABLE "whatsapp_messages" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "bill_id" UUID,
    "sender" "WhatsAppSender" NOT NULL,
    "sender_reason" VARCHAR(255),
    "to_phone" VARCHAR(30) NOT NULL,
    "meta_message_id" VARCHAR(255),
    "template_name" VARCHAR(100) NOT NULL,
    "status" "WhatsAppMsgStatus" NOT NULL DEFAULT 'QUEUED',
    "fail_reason" VARCHAR(500),
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "whatsapp_messages_restaurant_id_idx" ON "whatsapp_messages"("restaurant_id");

-- CreateIndex
CREATE INDEX "whatsapp_messages_bill_id_idx" ON "whatsapp_messages"("bill_id");

-- CreateIndex
CREATE INDEX "whatsapp_messages_meta_message_id_idx" ON "whatsapp_messages"("meta_message_id");

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "bills"("id") ON DELETE SET NULL ON UPDATE CASCADE;
