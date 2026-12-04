-- REST-115: hand-written data move. The waste log pre-fills this reason when a dish voided after
-- cooking started is logged as waste. New restaurants get it at signup.
INSERT INTO "waste_reasons" ("id", "restaurant_id", "name", "covered_by_buffer", "is_system", "is_active", "sort_order", "created_at", "updated_at")
SELECT gen_random_uuid(), r."id", 'Order voided', false, true, true,
  COALESCE((SELECT MAX(w."sort_order") + 1 FROM "waste_reasons" w WHERE w."restaurant_id" = r."id"), 0),
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "restaurants" r
ON CONFLICT ("restaurant_id", "name") DO NOTHING;
