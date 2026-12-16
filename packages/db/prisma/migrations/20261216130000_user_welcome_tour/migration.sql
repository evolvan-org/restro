-- REST-107: remember when each user finished or skipped the welcome tour.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "tour_completed_at" TIMESTAMPTZ(6);


-- Existing accounts already know the app; only accounts created from now on get the tour.
UPDATE "users" SET "tour_completed_at" = now();
