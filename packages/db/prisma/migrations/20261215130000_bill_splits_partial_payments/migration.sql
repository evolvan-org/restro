-- REST-132: split bills and partial payments.
-- Generated from the schema diff, then the partial indexes (which Prisma cannot express) were added
-- by hand: a bill may now have several payments, and a split root shares its order with children.

-- AlterEnum
ALTER TYPE "BillStatus" ADD VALUE 'SPLIT';

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'WALLET';

-- AlterEnum
ALTER TYPE "BillEventKind" ADD VALUE 'PAYMENT_PARTIAL';
ALTER TYPE "BillEventKind" ADD VALUE 'PAYMENT_FAILED';
ALTER TYPE "BillEventKind" ADD VALUE 'SPLIT';
ALTER TYPE "BillEventKind" ADD VALUE 'UNSPLIT';

-- DropIndex (one bill per order; replaced below by one root per order)
DROP INDEX "bills_order_id_key";

-- DropIndex (one COMPLETED payment per bill; a bill now takes partial payments)
DROP INDEX "payments_one_completed_per_bill";

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "claimed_items" JSONB,
ADD COLUMN     "parent_bill_id" UUID,
ADD COLUMN     "split_label" VARCHAR(80);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "failure_reason" VARCHAR(255),
ADD COLUMN     "idempotency_key" VARCHAR(64);

-- CreateIndex
CREATE INDEX "bills_order_id_idx" ON "bills"("order_id");

-- CreateIndex
CREATE INDEX "bills_parent_bill_id_idx" ON "bills"("parent_bill_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_bill_id_idempotency_key_key" ON "payments"("bill_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "bills" ADD CONSTRAINT "bills_parent_bill_id_fkey" FOREIGN KEY ("parent_bill_id") REFERENCES "bills"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One root bill per order: split children reuse the order, so only roots are unique per order.
CREATE UNIQUE INDEX "bills_one_root_per_order"
  ON "bills" ("order_id")
  WHERE "parent_bill_id" IS NULL;
