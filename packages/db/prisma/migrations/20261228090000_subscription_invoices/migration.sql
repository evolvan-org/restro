-- CreateEnum
CREATE TYPE "SubscriptionInvoiceStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

-- AlterTable
ALTER TABLE "restaurant_subscriptions" ADD COLUMN     "billing_day" SMALLINT;

-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "failed_at" TIMESTAMPTZ(6),
ADD COLUMN     "failure_reason" VARCHAR(500),
ADD COLUMN     "invoice_id" UUID;

-- CreateTable
CREATE TABLE "subscription_invoices" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "number" VARCHAR(16) NOT NULL,
    "package_id" UUID NOT NULL,
    "package_name" VARCHAR(100) NOT NULL,
    "kind" "SubscriptionPaymentKind" NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "status" "SubscriptionInvoiceStatus" NOT NULL DEFAULT 'OPEN',
    "price_paise" INTEGER NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "gst_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "due_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(200),
    "buyer_name" VARCHAR(255) NOT NULL,
    "buyer_address" VARCHAR(500),
    "buyer_gstin" VARCHAR(50),
    "seller_name" VARCHAR(255) NOT NULL,
    "seller_address" VARCHAR(500),
    "seller_gstin" VARCHAR(15),
    "sac_code" VARCHAR(8),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscription_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_invoice_counters" (
    "financial_year" VARCHAR(5) NOT NULL,
    "last_number" INTEGER NOT NULL,

    CONSTRAINT "subscription_invoice_counters_pkey" PRIMARY KEY ("financial_year")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_invoices_number_key" ON "subscription_invoices"("number");

-- CreateIndex
CREATE INDEX "subscription_invoices_restaurant_id_issued_at_idx" ON "subscription_invoices"("restaurant_id", "issued_at");

-- CreateIndex
CREATE INDEX "subscription_invoices_status_idx" ON "subscription_invoices"("status");

-- CreateIndex
CREATE INDEX "subscription_invoices_package_id_idx" ON "subscription_invoices"("package_id");

-- CreateIndex
CREATE INDEX "subscription_payments_invoice_id_idx" ON "subscription_payments"("invoice_id");

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "subscription_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One unpaid invoice per restaurant, and one invoice per term unless it was cancelled, so a job
-- that runs twice can't bill twice (Prisma can't express partial unique indexes).
CREATE UNIQUE INDEX "subscription_invoices_one_open_per_restaurant" ON "subscription_invoices"("restaurant_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "subscription_invoices_one_per_period" ON "subscription_invoices"("restaurant_id", "period_start") WHERE "status" <> 'CANCELLED' AND "kind" <> 'UPGRADE';

-- Invoices are kept forever.
CREATE FUNCTION "refuse_subscription_invoice_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Subscription invoices cannot be deleted';
END;
$$;
CREATE TRIGGER "subscription_invoices_no_delete" BEFORE DELETE ON "subscription_invoices"
FOR EACH ROW EXECUTE FUNCTION "refuse_subscription_invoice_delete"();

-- Managers, and custom roles that could already pay, can see and pay invoices (owners bypass).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT r."id", p."key"
FROM "roles" r
CROSS JOIN (VALUES ('subscription:read'), ('subscription:pay')) AS p("key")
WHERE NOT r."is_owner"
  AND (
    (r."is_system" AND r."name" = 'MANAGER')
    OR EXISTS (
      SELECT 1 FROM "role_permissions" rp
      WHERE rp."role_id" = r."id" AND rp."permission_key" = 'subscription:manage'
    )
  )
ON CONFLICT DO NOTHING;
