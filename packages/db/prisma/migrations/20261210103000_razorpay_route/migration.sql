BEGIN;

-- The standalone credential migration was only used locally. Preserve any
-- unexpected data if a copy of that feature branch was used elsewhere.
LOCK TABLE "restaurant_razorpay_credentials" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "restaurant_razorpay_credentials") THEN
    RAISE EXCEPTION 'Reconcile and remove standalone Razorpay credentials before migrating to Route';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "restaurant_razorpay_credentials" DROP CONSTRAINT "restaurant_razorpay_credentials_restaurant_id_fkey";

-- DropForeignKey
ALTER TABLE "payment_gateway_transactions" DROP CONSTRAINT "payment_gateway_transactions_restaurant_id_razorpay_creden_fkey";

-- DropIndex
DROP INDEX "payment_gateway_transactions_restaurant_id_razorpay_credent_idx";

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "razorpay_route_account_id" VARCHAR(100);

-- AlterTable
ALTER TABLE "payment_gateway_transactions" DROP COLUMN "razorpay_credential_id",
ADD COLUMN     "razorpay_route_account_id" VARCHAR(100);

-- DropTable
DROP TABLE "restaurant_razorpay_credentials";

COMMIT;
