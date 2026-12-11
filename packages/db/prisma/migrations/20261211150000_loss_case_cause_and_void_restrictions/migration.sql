-- Loss Detective case file (REST-151): a cause when a case is resolved, and void restrictions.

-- CreateEnum
CREATE TYPE "LossCaseCause" AS ENUM ('STAFF_MISUSE', 'WASTE_NOT_LOGGED', 'COUNT_ERROR', 'SUPPLIER_SHORT', 'RECIPE_WRONG', 'UNEXPLAINED');

-- AlterTable
ALTER TABLE "loss_cases" ADD COLUMN     "resolution_cause" "LossCaseCause";

-- CreateTable
CREATE TABLE "void_restrictions" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "loss_case_id" UUID,
    "created_by_id" UUID NOT NULL,
    "days" INTEGER NOT NULL,
    "until" TIMESTAMPTZ(6) NOT NULL,
    "lifted_at" TIMESTAMPTZ(6),
    "lifted_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "void_restrictions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "void_restrictions_restaurant_id_user_id_until_idx" ON "void_restrictions"("restaurant_id", "user_id", "until");

-- CreateIndex
CREATE INDEX "void_restrictions_loss_case_id_idx" ON "void_restrictions"("loss_case_id");

-- CreateIndex
CREATE INDEX "void_restrictions_user_id_idx" ON "void_restrictions"("user_id");

-- CreateIndex
CREATE INDEX "void_restrictions_created_by_id_idx" ON "void_restrictions"("created_by_id");

-- CreateIndex
CREATE INDEX "void_restrictions_lifted_by_id_idx" ON "void_restrictions"("lifted_by_id");

-- AddForeignKey
ALTER TABLE "void_restrictions" ADD CONSTRAINT "void_restrictions_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "void_restrictions" ADD CONSTRAINT "void_restrictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "void_restrictions" ADD CONSTRAINT "void_restrictions_loss_case_id_fkey" FOREIGN KEY ("loss_case_id") REFERENCES "loss_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "void_restrictions" ADD CONSTRAINT "void_restrictions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "void_restrictions" ADD CONSTRAINT "void_restrictions_lifted_by_id_fkey" FOREIGN KEY ("lifted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

