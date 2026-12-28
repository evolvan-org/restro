-- AlterEnum
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'BILL_RECEIPT_SEND';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BillEventKind" ADD VALUE 'PRINTED';
ALTER TYPE "BillEventKind" ADD VALUE 'REPRINTED';
ALTER TYPE "BillEventKind" ADD VALUE 'RECEIPT_SENT';

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "paid_print_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "guests" ADD COLUMN     "email" VARCHAR(255);

-- REST-134: default the reprint permission for the seeded Manager role.
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'bill:reprint'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
