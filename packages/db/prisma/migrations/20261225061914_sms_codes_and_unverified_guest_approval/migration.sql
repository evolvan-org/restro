-- AlterEnum
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'PHONE_OTP_SEND_RESTAURANT_HOUR';

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "guest_phone_approved_by_user_id" UUID,
ADD COLUMN     "guest_phone_verified_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX "reservations_guest_phone_approved_by_user_id_idx" ON "reservations"("guest_phone_approved_by_user_id");

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_guest_phone_approved_by_user_id_fkey" FOREIGN KEY ("guest_phone_approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing Manager roles get the new permission; new restaurants get it from the seed defaults.
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'reservation:approve-unverified'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
