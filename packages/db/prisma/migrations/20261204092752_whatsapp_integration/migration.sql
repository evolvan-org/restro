-- CreateEnum
CREATE TYPE "WhatsAppSender" AS ENUM ('RESTRO', 'OWN');

-- CreateEnum
CREATE TYPE "WhatsAppMsgStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'NOT_SENT');

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "wa_guest_receipts_enabled" BOOLEAN NOT NULL DEFAULT false;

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
