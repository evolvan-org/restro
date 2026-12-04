-- CreateEnum
CREATE TYPE "VoidReasonScope" AS ENUM ('ORDER', 'ITEM');

-- CreateEnum
CREATE TYPE "VoidResolutionStatus" AS ENUM ('NOT_REQUIRED', 'PENDING_RESOLUTION', 'LOGGED_AS_WASTE', 'SERVED_ELSEWHERE', 'RETURNED_TO_STOCK');

-- AlterEnum
ALTER TYPE "NotificationEntity" ADD VALUE 'kot-item-void';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'kot.item-voided';

-- AlterEnum
ALTER TYPE "StockMovementKind" ADD VALUE 'SALE_REVERSAL';

-- AlterTable
ALTER TABLE "kot_items" ADD COLUMN     "voided_quantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "voided_quantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN     "void_reason" VARCHAR(255),
ADD COLUMN     "voided_by_user_id" UUID;

-- CreateTable
CREATE TABLE "void_reasons" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "scope" "VoidReasonScope" NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "requires_note" BOOLEAN NOT NULL DEFAULT false,
    "usually_innocent" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "void_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kot_item_voids" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "kot_id" UUID,
    "kot_item_id" UUID,
    "quantity" INTEGER NOT NULL,
    "kot_status_at_void" "KotStatus",
    "reason_id" UUID,
    "reason_name" VARCHAR(80) NOT NULL,
    "note" VARCHAR(255),
    "voided_by_user_id" UUID NOT NULL,
    "order_captain_user_id" UUID,
    "voided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolution_status" "VoidResolutionStatus" NOT NULL,
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "waste_entry_id" UUID,
    "resolution_note" VARCHAR(255),

    CONSTRAINT "kot_item_voids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "void_reasons_restaurant_id_scope_idx" ON "void_reasons"("restaurant_id", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "void_reasons_restaurant_id_scope_name_key" ON "void_reasons"("restaurant_id", "scope", "name");

-- CreateIndex
CREATE UNIQUE INDEX "kot_item_voids_waste_entry_id_key" ON "kot_item_voids"("waste_entry_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_restaurant_id_voided_at_idx" ON "kot_item_voids"("restaurant_id", "voided_at");

-- CreateIndex
CREATE INDEX "kot_item_voids_restaurant_id_resolution_status_idx" ON "kot_item_voids"("restaurant_id", "resolution_status");

-- CreateIndex
CREATE INDEX "kot_item_voids_voided_by_user_id_voided_at_idx" ON "kot_item_voids"("voided_by_user_id", "voided_at");

-- CreateIndex
CREATE INDEX "kot_item_voids_order_captain_user_id_idx" ON "kot_item_voids"("order_captain_user_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_resolved_by_user_id_idx" ON "kot_item_voids"("resolved_by_user_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_order_id_idx" ON "kot_item_voids"("order_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_order_item_id_idx" ON "kot_item_voids"("order_item_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_kot_id_idx" ON "kot_item_voids"("kot_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_kot_item_id_idx" ON "kot_item_voids"("kot_item_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_reason_id_idx" ON "kot_item_voids"("reason_id");

-- CreateIndex
CREATE INDEX "orders_voided_by_user_id_idx" ON "orders"("voided_by_user_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_voided_by_user_id_fkey" FOREIGN KEY ("voided_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "void_reasons" ADD CONSTRAINT "void_reasons_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_kot_id_fkey" FOREIGN KEY ("kot_id") REFERENCES "kots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_kot_item_id_fkey" FOREIGN KEY ("kot_item_id") REFERENCES "kot_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_reason_id_fkey" FOREIGN KEY ("reason_id") REFERENCES "void_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_voided_by_user_id_fkey" FOREIGN KEY ("voided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_order_captain_user_id_fkey" FOREIGN KEY ("order_captain_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_waste_entry_id_fkey" FOREIGN KEY ("waste_entry_id") REFERENCES "waste_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: Prisma can't express these.
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_voided_quantity_range" CHECK ("voided_quantity" >= 0 AND "voided_quantity" <= "quantity");
ALTER TABLE "kot_items" ADD CONSTRAINT "kot_items_voided_quantity_range" CHECK ("voided_quantity" >= 0 AND "voided_quantity" <= "quantity");

-- Default void reasons for every existing restaurant (new ones get them at signup).
INSERT INTO "void_reasons" ("id", "restaurant_id", "scope", "name", "requires_note", "usually_innocent", "is_system", "is_active", "sort_order", "created_at", "updated_at")
SELECT gen_random_uuid(), r."id", d."scope"::"VoidReasonScope", d."name", d."requires_note", d."innocent", true, true, d."sort_order", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "restaurants" r
CROSS JOIN (VALUES
  ('ORDER', 'Guest left', false, false, 0),
  ('ORDER', 'Entered by mistake', false, true, 1),
  ('ORDER', 'Wrong table', false, true, 2),
  ('ORDER', 'Other', true, false, 3),
  ('ITEM', 'Guest changed mind', false, false, 0),
  ('ITEM', 'Wrong item entered', false, true, 1),
  ('ITEM', 'Taking too long', false, false, 2),
  ('ITEM', 'Other', true, false, 3)
) AS d("scope", "name", "requires_note", "innocent", "sort_order")
ON CONFLICT ("restaurant_id", "scope", "name") DO NOTHING;
