-- CreateEnum
CREATE TYPE "OverallRule" AS ENUM ('none', 'mean', 'best_seven');

-- CreateEnum
CREATE TYPE "ExamState" AS ENUM ('open', 'published');

-- CreateEnum
CREATE TYPE "SheetState" AS ENUM ('open', 'submitted', 'approved');

-- CreateEnum
CREATE TYPE "Absence" AS ENUM ('excused', 'unexcused', 'not_taking');

-- CreateTable
CREATE TABLE "grading_schemes" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "bands" JSONB NOT NULL,
    "overall" "OverallRule" NOT NULL,
    "totals" JSONB NOT NULL DEFAULT '[]',
    "second_language_counts" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grading_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "state" "ExamState" NOT NULL DEFAULT 'open',
    "comments_due" DATE,
    "published_at" TIMESTAMPTZ,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_parts" (
    "id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "weight" INTEGER NOT NULL,
    "max_mark" INTEGER NOT NULL,

    CONSTRAINT "exam_parts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mark_sheets" (
    "exam_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "state" "SheetState" NOT NULL DEFAULT 'open',
    "entered_by" UUID[],
    "return_note" TEXT,

    CONSTRAINT "mark_sheets_pkey" PRIMARY KEY ("exam_id","group_id")
);

-- CreateTable
CREATE TABLE "marks" (
    "part_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "score" DECIMAL(6,2),
    "absence" "Absence",

    CONSTRAINT "marks_pkey" PRIMARY KEY ("part_id","student_id","subject_id")
);

-- CreateTable
CREATE TABLE "subject_remarks" (
    "exam_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "subject_remarks_pkey" PRIMARY KEY ("exam_id","student_id","subject_id")
);

-- CreateTable
CREATE TABLE "report_comments" (
    "exam_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "class_text" TEXT NOT NULL DEFAULT '',
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "principal" TEXT NOT NULL DEFAULT '',
    "return_note" TEXT,

    CONSTRAINT "report_comments_pkey" PRIMARY KEY ("exam_id","student_id")
);

-- CreateTable
CREATE TABLE "student_activities" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT '',
    "achievement" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "student_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_versions" (
    "id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "grading_schemes_name_version_key" ON "grading_schemes"("name", "version");

-- CreateIndex
CREATE UNIQUE INDEX "exams_term_id_stream_id_key" ON "exams"("term_id", "stream_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_parts_exam_id_position_key" ON "exam_parts"("exam_id", "position");

-- CreateIndex
CREATE INDEX "marks_student_id_idx" ON "marks"("student_id");

-- CreateIndex
CREATE INDEX "student_activities_student_id_idx" ON "student_activities"("student_id");

-- CreateIndex
CREATE INDEX "report_versions_student_id_idx" ON "report_versions"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_versions_exam_id_student_id_version_key" ON "report_versions"("exam_id", "student_id", "version");

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "streams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "grading_schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_parts" ADD CONSTRAINT "exam_parts_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "teaching_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "exam_parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_remarks" ADD CONSTRAINT "subject_remarks_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_remarks" ADD CONSTRAINT "subject_remarks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_remarks" ADD CONSTRAINT "subject_remarks_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_comments" ADD CONSTRAINT "report_comments_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_comments" ADD CONSTRAINT "report_comments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_activities" ADD CONSTRAINT "student_activities_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_activities" ADD CONSTRAINT "student_activities_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "marks" ADD CONSTRAINT "marks_score_or_reason" CHECK (("score" IS NULL) <> ("absence" IS NULL));
ALTER TABLE "marks" ADD CONSTRAINT "marks_score_positive" CHECK ("score" >= 0);
