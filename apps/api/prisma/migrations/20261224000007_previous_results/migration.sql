-- CreateTable
CREATE TABLE "previous_results" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "school" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "exam" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "subjects" TEXT NOT NULL DEFAULT '',
    "proof" TEXT NOT NULL,
    "added_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "previous_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "previous_results_student_id_idx" ON "previous_results"("student_id");

-- AddForeignKey
ALTER TABLE "previous_results" ADD CONSTRAINT "previous_results_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

