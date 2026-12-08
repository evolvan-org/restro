-- CreateEnum
CREATE TYPE "PhoneOtpPurpose" AS ENUM ('OWNER_SIGNUP', 'QR_GUEST_JOIN', 'GUEST_INTAKE', 'RESTAURANT_CONTACT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuthRateLimitAction" ADD VALUE 'PHONE_OTP_SEND_PHONE_HOUR';
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'PHONE_OTP_SEND_IP_HOUR';
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'PHONE_OTP_SEND_ACTOR_HOUR';
ALTER TYPE "AuthRateLimitAction" ADD VALUE 'PHONE_OTP_VERIFY_IP';

-- AlterTable
ALTER TABLE "guests" ADD COLUMN     "phone_verified_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "guest_phone_verified_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "phone_verified_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "phone_otp_challenges" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID,
    "phone" VARCHAR(16) NOT NULL,
    "purpose" "PhoneOtpPurpose" NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "verification_token_hash" VARCHAR(64),
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "phone_otp_challenges_verification_token_hash_key" ON "phone_otp_challenges"("verification_token_hash");

-- CreateIndex
CREATE INDEX "phone_otp_challenges_phone_purpose_created_at_idx" ON "phone_otp_challenges"("phone", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "phone_otp_challenges_restaurant_id_idx" ON "phone_otp_challenges"("restaurant_id");

-- CreateIndex
CREATE INDEX "phone_otp_challenges_expires_at_idx" ON "phone_otp_challenges"("expires_at");

-- AddForeignKey
ALTER TABLE "phone_otp_challenges" ADD CONSTRAINT "phone_otp_challenges_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Normalize stored phone numbers to E.164 so lookups by the newly normalized input still find them.
-- Only unambiguous shapes are rewritten: numbers typed with a leading +, and Indian mobiles typed
-- as 10 digits (optionally with a trunk 0 or a 91 prefix). Anything else is left as it was.
CREATE FUNCTION pg_temp.to_e164(raw TEXT) RETURNS TEXT
LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE
    WHEN raw IS NULL THEN NULL
    WHEN raw ~ '^\s*\+' AND regexp_replace(raw, '\D', '', 'g') ~ '^[1-9][0-9]{7,14}$'
      THEN '+' || regexp_replace(raw, '\D', '', 'g')
    WHEN regexp_replace(raw, '\D', '', 'g') ~ '^0?[6-9][0-9]{9}$'
      THEN '+91' || right(regexp_replace(raw, '\D', '', 'g'), 10)
    WHEN regexp_replace(raw, '\D', '', 'g') ~ '^91[6-9][0-9]{9}$'
      THEN '+' || regexp_replace(raw, '\D', '', 'g')
  END
$$;

-- guests has a unique (restaurant_id, phone_number): skip rows whose normalized number is already
-- taken, and when several rows normalize to the same new number, rewrite only the oldest.
WITH candidates AS (
  SELECT id, restaurant_id, pg_temp.to_e164(phone_number) AS e164,
         row_number() OVER (
           PARTITION BY restaurant_id, pg_temp.to_e164(phone_number) ORDER BY created_at, id
         ) AS rank
  FROM guests
  WHERE pg_temp.to_e164(phone_number) IS NOT NULL
    AND pg_temp.to_e164(phone_number) <> phone_number
)
UPDATE guests AS g
SET phone_number = c.e164
FROM candidates AS c
WHERE g.id = c.id
  AND c.rank = 1
  AND NOT EXISTS (
    SELECT 1 FROM guests AS other
    WHERE other.restaurant_id = c.restaurant_id AND other.phone_number = c.e164
  );

UPDATE users
SET phone = pg_temp.to_e164(phone)
WHERE pg_temp.to_e164(phone) IS NOT NULL AND pg_temp.to_e164(phone) <> phone;

UPDATE restaurants
SET guest_phone = pg_temp.to_e164(guest_phone)
WHERE pg_temp.to_e164(guest_phone) IS NOT NULL AND pg_temp.to_e164(guest_phone) <> guest_phone;
