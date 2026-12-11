-- The seated party a QR visit belongs to (null until known). Approval uses it so a QR round
-- never lands on another party's bill just because both are at the same table.
ALTER TABLE "qr_sessions" ADD COLUMN "reservation_id" UUID;

CREATE INDEX "qr_sessions_reservation_id_idx" ON "qr_sessions"("reservation_id");

ALTER TABLE "qr_sessions" ADD CONSTRAINT "qr_sessions_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill open visits that already joined a party's order.
UPDATE "qr_sessions" s
SET "reservation_id" = o."reservation_id"
FROM "orders" o
WHERE s."order_id" = o."id" AND o."reservation_id" IS NOT NULL AND s."reservation_id" IS NULL;
