-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- Existing installs (they already have users) skip the first-run setup wizard.
INSERT INTO "settings" ("key", "value", "updated_at") SELECT 'setup.completed', 'true'::jsonb, CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM "users");
