-- CreateEnum
CREATE TYPE "LossFlagKind" AS ENUM ('VOID_AFTER_COOKING', 'REPEATED_VOIDS', 'BILL_CANCELLED_AFTER_COOKING', 'LARGE_DISCOUNT');

-- CreateEnum
CREATE TYPE "LossFlagStatus" AS ENUM ('NEW', 'SEEN', 'DISMISSED');

-- CreateTable
CREATE TABLE "loss_flags" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "kind" "LossFlagKind" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "summary" TEXT NOT NULL,
    "subject_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "local_day" DATE NOT NULL,
    "service_period_name" VARCHAR(80),
    "records" JSONB NOT NULL DEFAULT '[]',
    "dedupe_key" VARCHAR(255) NOT NULL,
    "status" "LossFlagStatus" NOT NULL DEFAULT 'NEW',
    "case_id" UUID,
    "seen_by_user_id" UUID,
    "seen_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "loss_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "loss_flags_restaurant_id_status_occurred_at_idx" ON "loss_flags"("restaurant_id", "status", "occurred_at");

-- CreateIndex
CREATE INDEX "loss_flags_case_id_idx" ON "loss_flags"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "loss_flags_restaurant_id_dedupe_key_key" ON "loss_flags"("restaurant_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "loss_flags" ADD CONSTRAINT "loss_flags_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_flags" ADD CONSTRAINT "loss_flags_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "loss_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_flags" ADD CONSTRAINT "loss_flags_seen_by_user_id_fkey" FOREIGN KEY ("seen_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
