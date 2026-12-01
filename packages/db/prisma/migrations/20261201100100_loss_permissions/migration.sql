-- REST-94: hand-written data move.
-- Default stock-count and Loss Detective permissions for the seeded system roles. The Account Owner bypasses checks and
-- carries no rows; custom roles are left alone (owners grant those in Settings → Roles).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", p."key"
FROM "roles" ro
CROSS JOIN (VALUES ('stock-count:write'), ('loss:read'), ('loss:manage')) AS p("key")
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
