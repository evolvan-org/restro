-- Restaurants still in setup whose plan was given by Restro (complimentary or set by an admin)
-- have nothing to pick, and can't: only a trial can be chosen. Without this they can't finish setup.
UPDATE "restaurant_subscriptions"
SET "plan_chosen_at" = "created_at"
WHERE "plan_chosen_at" IS NULL AND "status" <> 'TRIALING';
