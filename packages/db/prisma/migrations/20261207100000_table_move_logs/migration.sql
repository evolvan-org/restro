-- REST-118: history of guest parties moved between tables.
-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'table.moved';

-- CreateTable
CREATE TABLE "table_move_logs" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "reservation_id" UUID,
    "order_id" UUID,
    "qr_session_id" UUID,
    "from_table_id" UUID NOT NULL,
    "to_table_id" UUID NOT NULL,
    "from_captain_user_id" UUID,
    "to_captain_user_id" UUID,
    "actor_user_id" UUID NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_move_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "table_move_logs_restaurant_id_created_at_idx" ON "table_move_logs"("restaurant_id", "created_at");

-- CreateIndex
CREATE INDEX "table_move_logs_reservation_id_idx" ON "table_move_logs"("reservation_id");

-- CreateIndex
CREATE INDEX "table_move_logs_order_id_idx" ON "table_move_logs"("order_id");

-- CreateIndex
CREATE INDEX "table_move_logs_from_table_id_idx" ON "table_move_logs"("from_table_id");

-- CreateIndex
CREATE INDEX "table_move_logs_to_table_id_idx" ON "table_move_logs"("to_table_id");

-- CreateIndex
CREATE INDEX "table_move_logs_actor_user_id_idx" ON "table_move_logs"("actor_user_id");

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_from_table_id_fkey" FOREIGN KEY ("from_table_id") REFERENCES "restaurant_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_to_table_id_fkey" FOREIGN KEY ("to_table_id") REFERENCES "restaurant_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_move_logs" ADD CONSTRAINT "table_move_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- REST-118: hand-written data move.
-- "Change guest's table" defaults to the seeded Manager role only. The Account Owner bypasses checks
-- and carries no rows; Captain, Reception and custom roles get it only when an owner grants it in
-- Settings → Roles.
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT ro."id", 'reservation:move-table'
FROM "roles" ro
WHERE ro."is_system" = true AND ro."is_owner" = false AND ro."name" = 'MANAGER'
ON CONFLICT DO NOTHING;
