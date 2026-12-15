-- REST-151: close the inventory leaks found in the stock audit.
-- 1. A void served to another table links that table's ticket line (its stock goes back).
-- 2. Portions can have their own recipe; add-ons can use ingredients.
-- 3. A dish without a recipe can't be sold: it is switched off until it has one.

-- DropIndex
DROP INDEX "recipe_items_menu_item_id_stock_item_id_key";

-- AlterTable
ALTER TABLE "kot_item_voids" ADD COLUMN     "served_to_kot_item_id" UUID;

-- AlterTable
ALTER TABLE "recipe_items" ADD COLUMN     "variant_id" UUID;

-- CreateTable
CREATE TABLE "modifier_recipe_items" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "modifier_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" "Unit" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modifier_recipe_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modifier_recipe_items_restaurant_id_idx" ON "modifier_recipe_items"("restaurant_id");

-- CreateIndex
CREATE INDEX "modifier_recipe_items_stock_item_id_idx" ON "modifier_recipe_items"("stock_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "modifier_recipe_items_menu_item_id_modifier_id_stock_item_i_key" ON "modifier_recipe_items"("menu_item_id", "modifier_id", "stock_item_id");

-- CreateIndex
CREATE INDEX "kot_item_voids_served_to_kot_item_id_idx" ON "kot_item_voids"("served_to_kot_item_id");

-- CreateIndex
CREATE INDEX "recipe_items_variant_id_idx" ON "recipe_items"("variant_id");

-- AddForeignKey
ALTER TABLE "recipe_items" ADD CONSTRAINT "recipe_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "menu_item_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modifier_recipe_items" ADD CONSTRAINT "modifier_recipe_items_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modifier_recipe_items" ADD CONSTRAINT "modifier_recipe_items_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modifier_recipe_items" ADD CONSTRAINT "modifier_recipe_items_stock_item_id_fkey" FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kot_item_voids" ADD CONSTRAINT "kot_item_voids_served_to_kot_item_id_fkey" FOREIGN KEY ("served_to_kot_item_id") REFERENCES "kot_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One line per ingredient per recipe: the base recipe, and each portion's own recipe.
-- Prisma cannot express partial unique indexes in the schema, so they live here.
CREATE UNIQUE INDEX "recipe_items_base_ingredient_key"
  ON "recipe_items" ("menu_item_id", "stock_item_id")
  WHERE "variant_id" IS NULL;
CREATE UNIQUE INDEX "recipe_items_variant_ingredient_key"
  ON "recipe_items" ("variant_id", "stock_item_id")
  WHERE "variant_id" IS NOT NULL;

-- Only a combo (its parts carry the recipes) may go without a recipe of its own.
UPDATE "menu_items" m
SET "recipe_required" = true
WHERE m."recipe_required" = false
  AND jsonb_array_length(COALESCE(m."customizations"->'components', '[]'::jsonb)) = 0;

UPDATE "menu_items" m
SET "is_available" = false
WHERE m."is_available" = true
  AND jsonb_array_length(COALESCE(m."customizations"->'components', '[]'::jsonb)) = 0
  AND NOT EXISTS (
    SELECT 1 FROM "recipe_items" r
    WHERE r."menu_item_id" = m."id" AND r."variant_id" IS NULL AND r."is_active"
  );
