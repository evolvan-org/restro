-- REST-131: hand-written data move.
-- Managers can close the business day by default. The Account Owner bypasses checks and carries no
-- rows; custom roles are left alone (owners grant it in Settings → Roles).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'day-closing:manage'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
