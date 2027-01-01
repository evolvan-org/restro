-- REST-185: editing a phone used to leave `phone_verified_at` from the old number behind.
-- `wa_phone` starts as the verified sign-up number and only changes after its own check, so a phone
-- that differs from it can't be trusted. Those owners confirm the number by SMS instead.
UPDATE "users"
SET "phone_verified_at" = NULL
WHERE "phone_verified_at" IS NOT NULL
  AND "phone" IS DISTINCT FROM "wa_phone";
