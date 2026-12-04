CREATE TABLE "table_status_audit_logs" (
    "id" UUID NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "from_status_id" UUID NOT NULL,
    "to_status_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "is_manual" BOOLEAN NOT NULL DEFAULT true,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_status_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "table_status_audit_logs_restaurant_id_table_id_idx"
    ON "table_status_audit_logs"("restaurant_id", "table_id");
CREATE INDEX "table_status_audit_logs_restaurant_id_created_at_idx"
    ON "table_status_audit_logs"("restaurant_id", "created_at");

ALTER TABLE "table_status_audit_logs"
    ADD CONSTRAINT "table_status_audit_logs_restaurant_id_fkey" FOREIGN KEY ("restaurant_id")
        REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "table_status_audit_logs_table_id_fkey" FOREIGN KEY ("table_id")
        REFERENCES "restaurant_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "table_status_audit_logs_from_status_id_fkey" FOREIGN KEY ("from_status_id")
        REFERENCES "table_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "table_status_audit_logs_to_status_id_fkey" FOREIGN KEY ("to_status_id")
        REFERENCES "table_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "table_status_audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id")
        REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
