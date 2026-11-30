-- Sizes are configured only as portions (menu_item_variants). Drop the legacy JSON sizes.
-- Menu history snapshots keep their recorded sizes; order lines keep their own selection snapshots.
UPDATE "menu_items" SET "customizations" = "customizations" - 'variants'
WHERE "customizations" ? 'variants';

ALTER TABLE "menu_items" ALTER COLUMN "customizations"
  SET DEFAULT '{"groups":[],"components":[]}';
