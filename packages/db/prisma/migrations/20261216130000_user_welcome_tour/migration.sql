-- REST-107: remember when each user finished or skipped the welcome tour.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "tour_completed_at" TIMESTAMPTZ(6);

