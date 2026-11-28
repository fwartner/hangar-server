-- CreateTable
CREATE TABLE "shoot_days" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "call_time" TEXT,
    "wrap_time" TEXT,
    "location" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "crew" JSONB NOT NULL DEFAULT '[]',
    "gear" JSONB NOT NULL DEFAULT '[]',
    "shots" JSONB NOT NULL DEFAULT '[]',
    "created_by" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shoot_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shoot_days_date_idx" ON "shoot_days"("date");
