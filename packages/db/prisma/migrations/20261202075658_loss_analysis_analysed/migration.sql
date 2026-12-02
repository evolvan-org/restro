-- AlterTable
ALTER TABLE "loss_analyses" ADD COLUMN     "analysed_at" TIMESTAMPTZ(6),
ADD COLUMN     "analysed_by_user_id" UUID;

-- AddForeignKey
ALTER TABLE "loss_analyses" ADD CONSTRAINT "loss_analyses_analysed_by_user_id_fkey" FOREIGN KEY ("analysed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Analyses made before Analyze existed were run straight away on submit.
UPDATE "loss_analyses" SET "analysed_at" = "computed_at" WHERE "analysed_at" IS NULL;
