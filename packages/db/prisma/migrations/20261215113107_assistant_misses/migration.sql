-- CreateEnum
CREATE TYPE "AssistantMissKind" AS ENUM ('TOOL_ERROR', 'NO_TOOL', 'FAILED', 'TIMEOUT');

-- CreateTable
CREATE TABLE "assistant_misses" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "thread_id" UUID,
    "message_id" UUID,
    "kind" "AssistantMissKind" NOT NULL,
    "question" VARCHAR(500) NOT NULL,
    "tool_name" VARCHAR(60),
    "detail" JSONB,
    "model" VARCHAR(80),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_misses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_misses_restaurant_id_created_at_idx" ON "assistant_misses"("restaurant_id", "created_at");

-- CreateIndex
CREATE INDEX "assistant_misses_created_at_idx" ON "assistant_misses"("created_at");

-- CreateIndex
CREATE INDEX "assistant_misses_user_id_idx" ON "assistant_misses"("user_id");

-- AddForeignKey
ALTER TABLE "assistant_misses" ADD CONSTRAINT "assistant_misses_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_misses" ADD CONSTRAINT "assistant_misses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
