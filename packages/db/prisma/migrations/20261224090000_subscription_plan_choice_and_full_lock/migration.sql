-- AlterTable
ALTER TABLE "restaurant_subscriptions" ADD COLUMN     "full_lock_at" TIMESTAMPTZ(6),
ADD COLUMN     "gateway_customer_id" VARCHAR(100),
ADD COLUMN     "plan_chosen_at" TIMESTAMPTZ(6);

-- Restaurants that already finished setup don't pick a plan again.
UPDATE "restaurant_subscriptions" AS s
SET "plan_chosen_at" = s."created_at"
FROM "restaurants" AS r
WHERE r."id" = s."restaurant_id" AND r."onboarding_completed_at" IS NOT NULL;

-- They signed up when an ended plan was read-only: 7 days' notice before it blocks everything.
UPDATE "restaurant_subscriptions" SET "full_lock_at" = now() + interval '7 days'
WHERE "plan_chosen_at" IS NOT NULL;
