-- REST-159: hand-written data move.
-- Default the guest statistics permission for the seeded Manager role. The Account Owner bypasses checks and carries no
-- rows; custom roles are left alone (owners grant it in Settings → Roles).
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'guest:read'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
