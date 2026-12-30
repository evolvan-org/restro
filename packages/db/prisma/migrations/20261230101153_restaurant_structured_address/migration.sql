-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "address_district" VARCHAR(100),
ADD COLUMN     "address_line1" VARCHAR(150),
ADD COLUMN     "address_line2" VARCHAR(150),
ADD COLUMN     "address_pincode" VARCHAR(6),
ADD COLUMN     "address_state_code" VARCHAR(2);
