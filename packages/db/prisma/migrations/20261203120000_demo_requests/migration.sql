ALTER TYPE "AuthRateLimitAction" ADD VALUE 'DEMO_REQUEST_IP';

CREATE TABLE "demo_requests" (
    "id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(30) NOT NULL,
    "restaurant_name" VARCHAR(255) NOT NULL,
    "city" VARCHAR(120) NOT NULL,
    "outlet_count" INTEGER NOT NULL,
    "message" VARCHAR(2000),
    "notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "demo_requests_created_at_idx" ON "demo_requests"("created_at");
