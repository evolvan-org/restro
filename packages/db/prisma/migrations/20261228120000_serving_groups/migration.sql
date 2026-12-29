-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'order.next-group';

-- AlterTable
ALTER TABLE "kot_items" ADD COLUMN     "called_at" TIMESTAMPTZ(6),
ADD COLUMN     "ready_at" TIMESTAMPTZ(6),
ADD COLUMN     "ready_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "served_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "serving_group" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "menu_categories" ADD COLUMN     "serving_group" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "serving_group" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "serving_group" INTEGER NOT NULL DEFAULT 1;


-- REST-182: carry existing tickets over. Everything already sent was started when it was sent.
UPDATE "kot_items" SET
  "called_at" = "created_at",
  "ready_quantity" = CASE WHEN "status" IN ('READY', 'COMPLETED') THEN "quantity" - "voided_quantity" ELSE 0 END,
  "served_quantity" = CASE WHEN "status" = 'COMPLETED' THEN "quantity" - "voided_quantity" ELSE 0 END;
UPDATE "kot_items" i SET "ready_at" = k."ready_at"
FROM "kots" k
WHERE k."id" = i."kot_id" AND i."status" = 'READY';
-- Started tickets with every dish voided used to be tapped through by the station. Progress is now per
-- dish, so nothing on them can be tapped: complete them, or they would hold up the bill forever.
UPDATE "kots" k SET "status" = 'COMPLETED', "completed_at" = COALESCE(k."completed_at", now())
WHERE k."status" IN ('PREPARING', 'READY')
  AND EXISTS (SELECT 1 FROM "kot_items" i WHERE i."kot_id" = k."id")
  AND NOT EXISTS (
    SELECT 1 FROM "kot_items" i WHERE i."kot_id" = k."id" AND i."voided_quantity" < i."quantity"
  );
-- "ready_at" now means "ready and not yet sent", so served tickets no longer carry it.
UPDATE "kots" SET "ready_at" = NULL WHERE "status" = 'COMPLETED';

-- Rules Prisma can't express.
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_serving_group_check" CHECK ("serving_group" BETWEEN 1 AND 3);
ALTER TABLE "orders" ADD CONSTRAINT "orders_serving_group_check" CHECK ("serving_group" BETWEEN 1 AND 3);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_serving_group_check" CHECK ("serving_group" BETWEEN 1 AND 3);
ALTER TABLE "kot_items" ADD CONSTRAINT "kot_items_serving_group_check" CHECK ("serving_group" BETWEEN 1 AND 3);
ALTER TABLE "kot_items" ADD CONSTRAINT "kot_items_served_ready_check" CHECK (0 <= "served_quantity" AND "served_quantity" <= "ready_quantity");
