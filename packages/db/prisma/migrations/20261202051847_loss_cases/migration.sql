-- CreateEnum
CREATE TYPE "LossCaseStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "LossCaseConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "LossNarrativeStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "LossCaseEventKind" AS ENUM ('COMPUTED', 'OPENED', 'VIEWED', 'STATUS_CHANGED', 'ASSIGNED', 'NOTE', 'ACTION', 'EXPORTED', 'NARRATIVE_READY', 'NARRATIVE_FAILED');

-- AlterEnum
ALTER TYPE "AiJobKind" ADD VALUE 'LOSS_CASE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationEntity" ADD VALUE 'loss-case';
ALTER TYPE "NotificationEntity" ADD VALUE 'loss-flag';
ALTER TYPE "NotificationEntity" ADD VALUE 'stock-count';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'loss.case-opened';
ALTER TYPE "NotificationType" ADD VALUE 'loss.flag';
ALTER TYPE "NotificationType" ADD VALUE 'stock-count.recount-requested';

-- CreateTable
CREATE TABLE "loss_cases" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "variance_id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "previous_case_id" UUID,
    "status" "LossCaseStatus" NOT NULL DEFAULT 'OPEN',
    "confidence" "LossCaseConfidence" NOT NULL,
    "assignee_id" UUID,
    "actions" JSONB NOT NULL DEFAULT '{}',
    "est_monthly_food_cost" DECIMAL(14,2),
    "est_monthly_unbilled" DECIMAL(14,2),
    "findings" JSONB NOT NULL,
    "narrative_status" "LossNarrativeStatus" NOT NULL DEFAULT 'PENDING',
    "narrative" JSONB,
    "ai_job_id" UUID,
    "named_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "loss_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loss_case_evidence" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "step" INTEGER NOT NULL,
    "finding_type" VARCHAR(40) NOT NULL,
    "numbers" JSONB NOT NULL,
    "records" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loss_case_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loss_case_events" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "actor_id" UUID,
    "kind" "LossCaseEventKind" NOT NULL,
    "note" VARCHAR(2000),
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loss_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loss_cases_variance_id_key" ON "loss_cases"("variance_id");

-- CreateIndex
CREATE INDEX "loss_cases_restaurant_id_status_created_at_idx" ON "loss_cases"("restaurant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "loss_cases_stock_item_id_created_at_idx" ON "loss_cases"("stock_item_id", "created_at");

-- CreateIndex
CREATE INDEX "loss_cases_analysis_id_idx" ON "loss_cases"("analysis_id");

-- CreateIndex
CREATE INDEX "loss_cases_previous_case_id_idx" ON "loss_cases"("previous_case_id");

-- CreateIndex
CREATE INDEX "loss_cases_assignee_id_idx" ON "loss_cases"("assignee_id");

-- CreateIndex
CREATE UNIQUE INDEX "loss_cases_restaurant_id_number_key" ON "loss_cases"("restaurant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "loss_case_evidence_case_id_step_key" ON "loss_case_evidence"("case_id", "step");

-- CreateIndex
CREATE INDEX "loss_case_events_case_id_created_at_idx" ON "loss_case_events"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "loss_case_events_actor_id_idx" ON "loss_case_events"("actor_id");

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_variance_id_fkey" FOREIGN KEY ("variance_id") REFERENCES "loss_variances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "loss_analyses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_previous_case_id_fkey" FOREIGN KEY ("previous_case_id") REFERENCES "loss_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_cases" ADD CONSTRAINT "loss_cases_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_case_evidence" ADD CONSTRAINT "loss_case_evidence_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "loss_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_case_events" ADD CONSTRAINT "loss_case_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "loss_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loss_case_events" ADD CONSTRAINT "loss_case_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
