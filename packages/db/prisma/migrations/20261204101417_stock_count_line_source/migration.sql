-- CreateEnum
CREATE TYPE "StockCountLineSource" AS ENUM ('COUNTED', 'ASSUMED');

-- AlterTable
ALTER TABLE "stock_count_lines" ADD COLUMN     "source" "StockCountLineSource" NOT NULL DEFAULT 'COUNTED';
