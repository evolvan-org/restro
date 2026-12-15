-- REST-151: voids after prep can stay on the bill ("guest still pays"), and a new outcome.

-- AlterEnum
ALTER TYPE "VoidResolutionStatus" ADD VALUE 'GIVEN_TO_GUEST';

-- AlterTable
ALTER TABLE "void_reasons" ADD COLUMN "charge_if_prepared" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "kot_item_voids" ADD COLUMN "charged_to_guest" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN "charged_void_quantity" INTEGER NOT NULL DEFAULT 0;

-- Seeded default: "Guest changed mind" presets "Guest still pays" in existing restaurants too.
UPDATE "void_reasons"
SET "charge_if_prepared" = true
WHERE "scope" = 'ITEM' AND "is_system" = true AND "name" = 'Guest changed mind';
