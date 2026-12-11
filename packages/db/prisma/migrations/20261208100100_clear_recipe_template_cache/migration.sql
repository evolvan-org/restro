-- REST-127: the global recipe cache could hold free text steered by one tenant's dish names.
-- It is only a cache, so it is emptied and refills under the stricter rules.
DELETE FROM "recipe_templates";
