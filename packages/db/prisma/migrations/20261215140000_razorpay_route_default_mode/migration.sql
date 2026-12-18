-- New restaurants get paid through Restro (Razorpay Route) by default. Existing restaurants keep their mode.
ALTER TABLE "restaurants" ALTER COLUMN "razorpay_payment_mode" SET DEFAULT 'ROUTE';
