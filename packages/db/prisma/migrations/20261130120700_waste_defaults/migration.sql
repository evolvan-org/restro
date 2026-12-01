-- REST-102: hand-written data move.
-- 1. Default waste reasons for every existing restaurant (new ones get them at signup).
INSERT INTO "waste_reasons" ("id", "restaurant_id", "name", "covered_by_buffer", "is_system", "is_active", "sort_order", "created_at", "updated_at")
SELECT gen_random_uuid(), r."id", d."name", d."covered", true, true, d."sort_order", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "restaurants" r
CROSS JOIN (VALUES
  ('Prep trim / peeling', true, 0),
  ('Spill', false, 1),
  ('Dropped / accident', false, 2),
  ('Expired / spoiled', false, 3),
  ('Overcooked / burnt', false, 4),
  ('Guest return', false, 5)
) AS d("name", "covered", "sort_order")
ON CONFLICT ("restaurant_id", "name") DO NOTHING;

-- 2. Default waste permissions for the seeded system roles (the Account Owner bypasses checks and
--    carries no rows). Custom roles are left alone: owners grant those in Settings → Roles.
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", p."key"
FROM "roles" ro
CROSS JOIN (VALUES ('waste:log'), ('waste:read'), ('waste:review')) AS p("key")
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'waste:log'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" IN ('KITCHEN_STAFF', 'BAR_STAFF')
ON CONFLICT DO NOTHING;
