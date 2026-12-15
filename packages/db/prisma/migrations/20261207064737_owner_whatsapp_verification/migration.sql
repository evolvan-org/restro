-- AlterEnum
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'WA_CODE_SEND_HOUR';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "wa_opt_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "wa_phone" VARCHAR(30),
ADD COLUMN     "wa_phone_verified_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "whatsapp_phone_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "phone" VARCHAR(30) NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts_left" INTEGER NOT NULL DEFAULT 3,
    "meta_message_id" VARCHAR(255),
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_phone_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "whatsapp_phone_verifications_user_id_created_at_idx" ON "whatsapp_phone_verifications"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "whatsapp_phone_verifications" ADD CONSTRAINT "whatsapp_phone_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
