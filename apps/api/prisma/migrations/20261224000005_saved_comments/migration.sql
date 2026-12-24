-- CreateEnum
CREATE TYPE "CommentKind" AS ENUM ('doing_well', 'steady', 'improved', 'needs_support', 'activities');

-- CreateTable
CREATE TABLE "saved_comments" (
    "id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "kind" "CommentKind" NOT NULL,
    "owner_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_comments_owner_id_idx" ON "saved_comments"("owner_id");

-- AddForeignKey
ALTER TABLE "saved_comments" ADD CONSTRAINT "saved_comments_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Something to start from. The principal can remove any of these.
INSERT INTO "saved_comments" ("id", "kind", "text") VALUES
  (gen_random_uuid(), 'doing_well', '{name} has had an excellent term. Keep up this standard.'),
  (gen_random_uuid(), 'doing_well', '{name} works with care and understands the work well. Aim for the top level next term.'),
  (gen_random_uuid(), 'doing_well', 'Very good results, {name}. Keep reading widely beyond the textbooks.'),
  (gen_random_uuid(), 'steady', '{name} is making steady progress. Regular revision at home will lift these results.'),
  (gen_random_uuid(), 'steady', 'A fair term. {name} can do better by practising past questions every week.'),
  (gen_random_uuid(), 'steady', '{name} takes part well in class. More care in written work will bring better marks.'),
  (gen_random_uuid(), 'improved', '{name} has improved this term. Well done, and keep going.'),
  (gen_random_uuid(), 'needs_support', '{name} found some subjects hard this term. Ask the subject teachers for help early.'),
  (gen_random_uuid(), 'needs_support', '{name} can improve with a daily study plan. Support from home will help.'),
  (gen_random_uuid(), 'needs_support', 'These results are below what {name} can do. Let us agree on clear targets for next term.'),
  (gen_random_uuid(), 'activities', '{name} also does well in co-curricular activities and balances them with class work.'),
  (gen_random_uuid(), 'activities', '{name} is encouraged to join a club or sport next term.');
