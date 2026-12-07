-- CreateEnum
CREATE TYPE "BillEventKind" AS ENUM ('GENERATED', 'DISCOUNT_CHANGED', 'ITEM_VOIDED', 'CANCELLED', 'REGENERATED', 'PAID');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "guest_count" INTEGER;

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "flag_large_discount_pct" DECIMAL(5,2) NOT NULL DEFAULT 15,
ADD COLUMN     "flag_repeated_voids" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "loss_critical_min_amount" DECIMAL(12,2) NOT NULL DEFAULT 500,
ADD COLUMN     "loss_critical_pct" DECIMAL(5,2) NOT NULL DEFAULT 10,
ADD COLUMN     "loss_tolerance_pct" DECIMAL(5,2) NOT NULL DEFAULT 3,
ADD COLUMN     "stock_count_blind_default" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "bill_events" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "kind" "BillEventKind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" VARCHAR(255),
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bill_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_periods" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bill_events_restaurant_id_created_at_idx" ON "bill_events"("restaurant_id", "created_at");

-- CreateIndex
CREATE INDEX "bill_events_restaurant_id_kind_created_at_idx" ON "bill_events"("restaurant_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "bill_events_bill_id_idx" ON "bill_events"("bill_id");

-- CreateIndex
CREATE INDEX "bill_events_actor_id_idx" ON "bill_events"("actor_id");

-- CreateIndex
CREATE INDEX "service_periods_restaurant_id_idx" ON "service_periods"("restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_periods_restaurant_id_name_key" ON "service_periods"("restaurant_id", "name");

-- AddForeignKey
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_periods" ADD CONSTRAINT "service_periods_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written: sane service-period bounds, and default periods for existing restaurants
-- (new ones get them at signup).
ALTER TABLE "service_periods" ADD CONSTRAINT "service_periods_minutes_range"
  CHECK ("start_minute" BETWEEN 0 AND 1439 AND "end_minute" BETWEEN 0 AND 1440 AND "start_minute" <> "end_minute");

INSERT INTO "service_periods" ("id", "restaurant_id", "name", "start_minute", "end_minute", "sort_order", "created_at", "updated_at")
SELECT gen_random_uuid(), r."id", d."name", d."start_minute", d."end_minute", d."sort_order", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "restaurants" r
CROSS JOIN (VALUES ('Lunch', 660, 960, 0), ('Evening', 1080, 1440, 1)) AS d("name", "start_minute", "end_minute", "sort_order")
ON CONFLICT ("restaurant_id", "name") DO NOTHING;

-- Orders already open get their reservation's party size as covers.
UPDATE "orders" o SET "guest_count" = r."party_size"
FROM "reservations" r
WHERE o."reservation_id" = r."id" AND o."guest_count" IS NULL;
