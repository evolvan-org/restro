-- AlterTable
ALTER TABLE "kots" ADD COLUMN     "ready_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "dispatch_bar_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "dispatch_kitchen_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Tickets already waiting: the last change is the closest record of when they became ready.
UPDATE "kots" SET "ready_at" = "updated_at" WHERE "status" = 'READY';

-- REST-180: managers and captains can send ready orders by default (owners bypass every check).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT r."id", 'kot:dispatch'
FROM "roles" r
WHERE r."is_system" AND NOT r."is_owner" AND r."name" IN ('MANAGER', 'CAPTAIN')
ON CONFLICT DO NOTHING;
