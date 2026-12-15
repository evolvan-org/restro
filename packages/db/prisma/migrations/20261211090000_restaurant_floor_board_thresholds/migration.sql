-- REST-150: per-restaurant floor-board attention thresholds. Defaults equal the values that were
-- hard-coded in the web app, so existing restaurants see no change.

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "turn_target_minutes" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN     "cleaning_target_minutes" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "arriving_soon_minutes" INTEGER NOT NULL DEFAULT 15;

-- Ranges kept in step with MIN/MAX_*_MINUTES in @rms/shared floor-board-thresholds (Prisma can't
-- express them).
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_turn_target_minutes_range"
  CHECK ("turn_target_minutes" BETWEEN 15 AND 480);
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_cleaning_target_minutes_range"
  CHECK ("cleaning_target_minutes" BETWEEN 1 AND 120);
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_arriving_soon_minutes_range"
  CHECK ("arriving_soon_minutes" BETWEEN 1 AND 90);
