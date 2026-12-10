-- REST-143: a reserved table stays held for a grace period after the booking time; once it passes,
-- the table sweep marks the still-BOOKED reservation NO_SHOW and frees the table. Existing stale
-- BOOKED rows are expired by the first sweep after deploy (same code path, no data migration here).

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "reservation_grace_minutes" INTEGER NOT NULL DEFAULT 15;

-- Range kept in step with MIN/MAX_RESERVATION_GRACE_MINUTES in @rms/shared (Prisma can't express it).
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_reservation_grace_minutes_range"
  CHECK ("reservation_grace_minutes" BETWEEN 0 AND 60);

-- CreateIndex: the sweep looks up BOOKED rows past their grace period per restaurant.
CREATE INDEX "reservations_restaurant_id_status_reservation_at_idx" ON "reservations"("restaurant_id", "status", "reservation_at");
