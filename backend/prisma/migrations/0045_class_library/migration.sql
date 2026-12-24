ALTER TABLE "edu_resources" ADD COLUMN "folder_id" UUID, ADD COLUMN "position" SMALLINT NOT NULL DEFAULT 0, ADD COLUMN "notes" TEXT, ADD COLUMN "media_path" VARCHAR(80);

CREATE TABLE "class_folders" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "grade" SMALLINT NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "about" VARCHAR(200),
  "position" SMALLINT NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "class_folders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "class_folders_grade_name_key" ON "class_folders"("grade", "name");

CREATE TABLE "learn_viewed" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "group_id" UUID NOT NULL,
  "viewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_viewed_pkey" PRIMARY KEY ("child_id", "group_id")
);
