-- CreateTable
CREATE TABLE "restaurant_razorpay_onboarding" (
    "restaurant_id" UUID NOT NULL,
    "account_id" VARCHAR(100) NOT NULL,
    "product_id" VARCHAR(100) NOT NULL,
    "test_mode" BOOLEAN NOT NULL,
    "status" VARCHAR(32) NOT NULL,

    CONSTRAINT "restaurant_razorpay_onboarding_pkey" PRIMARY KEY ("restaurant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_razorpay_onboarding_account_id_key" ON "restaurant_razorpay_onboarding"("account_id");

-- AddForeignKey
ALTER TABLE "restaurant_razorpay_onboarding" ADD CONSTRAINT "restaurant_razorpay_onboarding_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

