-- AlterTable
ALTER TABLE "restaurant_tables" ADD COLUMN     "merged_into_table_id" UUID;

-- CreateTable
CREATE TABLE "reservation_tables" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reservation_tables_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reservation_tables_restaurant_id_idx" ON "reservation_tables"("restaurant_id");

-- CreateIndex
CREATE INDEX "reservation_tables_table_id_idx" ON "reservation_tables"("table_id");

-- CreateIndex
CREATE UNIQUE INDEX "reservation_tables_reservation_id_table_id_key" ON "reservation_tables"("reservation_id", "table_id");

-- CreateIndex
CREATE INDEX "restaurant_tables_merged_into_table_id_idx" ON "restaurant_tables"("merged_into_table_id");

-- AddForeignKey
ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_merged_into_table_id_fkey" FOREIGN KEY ("merged_into_table_id") REFERENCES "restaurant_tables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "restaurant_tables"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (Prisma cannot express this): a table can never be merged into itself.
ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_not_merged_into_self"
  CHECK ("merged_into_table_id" IS NULL OR "merged_into_table_id" <> "id");
