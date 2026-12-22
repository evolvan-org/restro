-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'COMPLIMENTARY', 'EXPIRED', 'CANCELED');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "EntitlementSource" AS ENUM ('PACKAGE', 'GRANT');

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "last_active_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "packages" (
    "id" UUID NOT NULL,
    "key" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "monthly_price_paise" INTEGER NOT NULL,
    "annual_price_paise" INTEGER NOT NULL,
    "is_all_access" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_features" (
    "package_id" UUID NOT NULL,
    "feature_key" VARCHAR(50) NOT NULL,

    CONSTRAINT "package_features_pkey" PRIMARY KEY ("package_id","feature_key")
);

-- CreateTable
CREATE TABLE "restaurant_subscriptions" (
    "restaurant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "interval" "BillingInterval",
    "price_paise" INTEGER,
    "trial_ends_at" TIMESTAMPTZ(6),
    "current_period_start" TIMESTAMPTZ(6),
    "current_period_end" TIMESTAMPTZ(6),
    "pending_package_id" UUID,
    "pending_change_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "restaurant_subscriptions_pkey" PRIMARY KEY ("restaurant_id")
);

-- CreateTable
CREATE TABLE "restaurant_entitlements" (
    "restaurant_id" UUID NOT NULL,
    "feature_key" VARCHAR(50) NOT NULL,
    "source" "EntitlementSource" NOT NULL DEFAULT 'PACKAGE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restaurant_entitlements_pkey" PRIMARY KEY ("restaurant_id","feature_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "packages_key_key" ON "packages"("key");

-- CreateIndex
CREATE INDEX "restaurant_subscriptions_package_id_idx" ON "restaurant_subscriptions"("package_id");

-- CreateIndex
CREATE INDEX "restaurant_subscriptions_pending_package_id_idx" ON "restaurant_subscriptions"("pending_package_id");

-- CreateIndex
CREATE INDEX "restaurant_subscriptions_status_current_period_end_idx" ON "restaurant_subscriptions"("status", "current_period_end");

-- CreateIndex
CREATE INDEX "restaurant_entitlements_restaurant_id_idx" ON "restaurant_entitlements"("restaurant_id");

-- AddForeignKey
ALTER TABLE "package_features" ADD CONSTRAINT "package_features_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restaurant_subscriptions" ADD CONSTRAINT "restaurant_subscriptions_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restaurant_subscriptions" ADD CONSTRAINT "restaurant_subscriptions_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restaurant_subscriptions" ADD CONSTRAINT "restaurant_subscriptions_pending_package_id_fkey" FOREIGN KEY ("pending_package_id") REFERENCES "packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restaurant_entitlements" ADD CONSTRAINT "restaurant_entitlements_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Seed packages (hand-written; mirrors SEED_PACKAGES in @rms/entitlements, drift-guarded by a test)
INSERT INTO "packages" ("id", "key", "name", "description", "sort_order", "monthly_price_paise", "annual_price_paise", "is_all_access", "is_active", "created_at", "updated_at") VALUES
    (gen_random_uuid(), 'silver', 'Silver', 'Core operations for a single restaurant.', 1, 79900, 799000, false, true, now(), now()),
    (gen_random_uuid(), 'gold', 'Gold', 'Adds QR ordering, payments, printing, stock and workforce.', 2, 149900, 1499000, false, true, now(), now()),
    (gen_random_uuid(), 'platinum', 'Platinum', 'Adds WhatsApp, advanced reports and AI tools.', 3, 249900, 2499000, false, true, now(), now()),
    (gen_random_uuid(), 'diamond', 'Diamond', 'Everything, including loss control and every future module.', 4, 399900, 3999000, true, true, now(), now());

-- Seed package features (all-access packages need no rows)
INSERT INTO "package_features" ("package_id", "feature_key")
SELECT p."id", f."feature_key" FROM "packages" p
JOIN (VALUES
    ('gold', 'qr-ordering'),
    ('gold', 'online-payments'),
    ('gold', 'thermal-printing'),
    ('gold', 'inventory'),
    ('gold', 'margins'),
    ('gold', 'waste'),
    ('gold', 'operating-tasks'),
    ('gold', 'workforce'),
    ('platinum', 'qr-ordering'),
    ('platinum', 'online-payments'),
    ('platinum', 'thermal-printing'),
    ('platinum', 'inventory'),
    ('platinum', 'margins'),
    ('platinum', 'waste'),
    ('platinum', 'operating-tasks'),
    ('platinum', 'workforce'),
    ('platinum', 'whatsapp'),
    ('platinum', 'advanced-reports'),
    ('platinum', 'ai-scans'),
    ('platinum', 'ai-assistant')
) AS f("package_key", "feature_key") ON f."package_key" = p."key";

-- Backfill: every existing restaurant gets Diamond, complimentary, no expiry
INSERT INTO "restaurant_subscriptions" ("restaurant_id", "package_id", "status", "created_at", "updated_at")
SELECT r."id", (SELECT "id" FROM "packages" WHERE "key" = 'diamond'), 'COMPLIMENTARY', now(), now()
FROM "restaurants" r;
