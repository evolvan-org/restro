-- REST-131: day closing and business-day stamping. Generated structure, hand-ordered so existing
-- rows are backfilled before business_date becomes NOT NULL.
-- CreateEnum
CREATE TYPE "DayClosingStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "DayClosingEventKind" AS ENUM ('CLOSED', 'FORCE_CLOSED', 'REOPENED');

-- AlterEnum
ALTER TYPE "NotificationEntity" ADD VALUE 'day-closing';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'day-closing.closed';

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "business_date" DATE;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "business_date" DATE;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "business_date" DATE;

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "day_closing_cutoff_minute" INTEGER NOT NULL DEFAULT 240,
ADD COLUMN     "day_closing_variance_alert" DECIMAL(12,2) NOT NULL DEFAULT 100,
ADD COLUMN     "wa_day_closing_summary_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "day_closings" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "status" "DayClosingStatus" NOT NULL DEFAULT 'CLOSED',
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_user_id" UUID,
    "locked_at" TIMESTAMPTZ(6),
    "expected_totals" JSONB NOT NULL DEFAULT '{}',
    "attention" JSONB NOT NULL DEFAULT '{}',
    "expected_cash" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "counted_cash" DECIMAL(12,2),
    "cash_variance" DECIMAL(12,2),
    "notes" VARCHAR(500),
    "force_closed" BOOLEAN NOT NULL DEFAULT false,
    "override_reason" VARCHAR(255),
    "carried_orders" INTEGER NOT NULL DEFAULT 0,
    "carried_bills" INTEGER NOT NULL DEFAULT 0,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "reopened_at" TIMESTAMPTZ(6),
    "reopened_by_user_id" UUID,
    "reopen_reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

CONSTRAINT "day_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "day_closing_events" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "day_closing_id" UUID NOT NULL,
    "kind" "DayClosingEventKind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" VARCHAR(255),
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "day_closing_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "day_closings_restaurant_id_status_business_date_idx" ON "day_closings"("restaurant_id", "status", "business_date");

-- CreateIndex
CREATE INDEX "day_closings_closed_by_user_id_idx" ON "day_closings"("closed_by_user_id");

-- CreateIndex
CREATE INDEX "day_closings_reopened_by_user_id_idx" ON "day_closings"("reopened_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "day_closings_restaurant_id_business_date_key" ON "day_closings"("restaurant_id", "business_date");

-- CreateIndex
CREATE INDEX "day_closing_events_restaurant_id_created_at_idx" ON "day_closing_events"("restaurant_id", "created_at");

-- CreateIndex
CREATE INDEX "day_closing_events_day_closing_id_idx" ON "day_closing_events"("day_closing_id");

-- CreateIndex
CREATE INDEX "day_closing_events_actor_id_idx" ON "day_closing_events"("actor_id");

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_closed_by_user_id_fkey" FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_reopened_by_user_id_fkey" FOREIGN KEY ("reopened_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closing_events" ADD CONSTRAINT "day_closing_events_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closing_events" ADD CONSTRAINT "day_closing_events_day_closing_id_fkey" FOREIGN KEY ("day_closing_id") REFERENCES "day_closings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closing_events" ADD CONSTRAINT "day_closing_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill business_date at the default 04:00 cutoff (240 minutes) in each restaurant's timezone.
UPDATE "orders" o
SET "business_date" = ((o."opened_at" AT TIME ZONE r."timezone") - interval '240 minutes')::date
FROM "restaurants" r
WHERE r."id" = o."restaurant_id";

UPDATE "bills" b
SET "business_date" = ((CASE WHEN b."status" = 'PAID' THEN COALESCE(b."paid_at", b."generated_at") ELSE b."generated_at" END
    AT TIME ZONE r."timezone") - interval '240 minutes')::date
FROM "restaurants" r
WHERE r."id" = b."restaurant_id";

UPDATE "payments" p
SET "business_date" = ((COALESCE(p."paid_at", p."created_at") AT TIME ZONE r."timezone") - interval '240 minutes')::date
FROM "bills" b
JOIN "restaurants" r ON r."id" = b."restaurant_id"
WHERE b."id" = p."bill_id";

ALTER TABLE "orders" ALTER COLUMN "business_date" SET NOT NULL;
ALTER TABLE "bills" ALTER COLUMN "business_date" SET NOT NULL;
ALTER TABLE "payments" ALTER COLUMN "business_date" SET NOT NULL;

-- CreateIndex
CREATE INDEX "bills_restaurant_id_business_date_status_idx" ON "bills"("restaurant_id", "business_date", "status");

-- CreateIndex
CREATE INDEX "orders_restaurant_id_business_date_status_idx" ON "orders"("restaurant_id", "business_date", "status");

-- CreateIndex
CREATE INDEX "payments_business_date_idx" ON "payments"("business_date");

-- Past days with nothing still open on or before them are closed as legacy (no reconciliation).
INSERT INTO "day_closings" ("id", "restaurant_id", "business_date", "status", "opened_at", "closed_at", "locked_at", "legacy", "updated_at")
SELECT gen_random_uuid(), d."restaurant_id", d."business_date", 'CLOSED',
       (d."business_date"::timestamp + interval '240 minutes') AT TIME ZONE r."timezone",
       now(), now(), true, now()
FROM (
  SELECT "restaurant_id", "business_date" FROM "orders"
  UNION
  SELECT "restaurant_id", "business_date" FROM "bills"
) d
JOIN "restaurants" r ON r."id" = d."restaurant_id"
WHERE d."business_date" < ((now() AT TIME ZONE r."timezone") - interval '240 minutes')::date
  AND NOT EXISTS (
    SELECT 1 FROM "orders" o
    WHERE o."restaurant_id" = d."restaurant_id" AND o."business_date" <= d."business_date"
      AND o."status" IN ('OPEN', 'SUBMITTED') AND o."deleted_at" IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM "bills" b
    WHERE b."restaurant_id" = d."restaurant_id" AND b."business_date" <= d."business_date"
      AND b."status" = 'OPEN'
  )
ON CONFLICT ("restaurant_id", "business_date") DO NOTHING;
