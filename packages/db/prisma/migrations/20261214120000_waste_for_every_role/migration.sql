-- REST-151: waste from the order screen and the kitchen / bar displays.

-- CreateEnum
CREATE TYPE "StationWasteState" AS ENUM ('AWAITING_CAPTAIN', 'REMADE', 'TAKEN_OFF_BILL');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'kot.item-wasted';

-- AlterTable: a display without a camera logs waste now and the photo comes later.
ALTER TABLE "waste_entries" ALTER COLUMN "photo_mime_type" DROP NOT NULL;

-- AlterTable
ALTER TABLE "kot_item_voids" ADD COLUMN     "station_waste" "StationWasteState";

-- Hand-written data move: every role logs waste. The Account Owner bypasses checks and carries
-- no rows; system and custom roles alike get waste:log.
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'waste:log'
FROM "roles" ro
WHERE ro."is_owner" = false
ON CONFLICT DO NOTHING;
