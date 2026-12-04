-- AlterEnum
ALTER TYPE "AiJobKind" ADD VALUE 'LOSS_COUNT_SUMMARY';

-- AlterTable
ALTER TABLE "loss_analyses"
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "summary_ai_job_id" UUID,
ADD COLUMN     "summary_status" "LossNarrativeStatus";
