-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "qr_feedback_form" JSONB;

-- AlterTable
ALTER TABLE "qr_feedback" ADD COLUMN     "captain_note" VARCHAR(500),
ADD COLUMN     "captain_rating" INTEGER,
ADD COLUMN     "captain_user_id" UUID,
ADD COLUMN     "criteria" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "guest_id" UUID,
ADD COLUMN     "order_id" UUID,
ADD COLUMN     "qr_guest_id" UUID;

-- CreateIndex
CREATE INDEX "qr_feedback_restaurant_id_captain_user_id_idx" ON "qr_feedback"("restaurant_id", "captain_user_id");

-- AddForeignKey
ALTER TABLE "qr_feedback" ADD CONSTRAINT "qr_feedback_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_feedback" ADD CONSTRAINT "qr_feedback_qr_guest_id_fkey" FOREIGN KEY ("qr_guest_id") REFERENCES "qr_guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_feedback" ADD CONSTRAINT "qr_feedback_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_feedback" ADD CONSTRAINT "qr_feedback_captain_user_id_fkey" FOREIGN KEY ("captain_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

