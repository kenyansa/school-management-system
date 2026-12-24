-- CreateTable
CREATE TABLE "stand_ins" (
    "id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "from" DATE NOT NULL,
    "to" DATE NOT NULL,
    "ended_at" TIMESTAMPTZ,
    "named_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stand_ins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stand_ins_user_id_idx" ON "stand_ins"("user_id");

-- CreateIndex
CREATE INDEX "stand_ins_class_id_idx" ON "stand_ins"("class_id");

-- AddForeignKey
ALTER TABLE "stand_ins" ADD CONSTRAINT "stand_ins_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stand_ins" ADD CONSTRAINT "stand_ins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stand_ins" ADD CONSTRAINT "stand_ins_days_in_order" CHECK ("from" <= "to");
