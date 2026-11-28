-- CreateTable
CREATE TABLE "deliveries" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL DEFAULT '',
    "token" TEXT NOT NULL,
    "pass" TEXT,
    "download" BOOLEAN NOT NULL DEFAULT true,
    "expires_at" TIMESTAMP(3),
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "created_by" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_versions" (
    "id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "asset_ids" JSONB NOT NULL,
    "decision" TEXT,
    "decided_by" TEXT,
    "decision_note" TEXT NOT NULL DEFAULT '',
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_notes" (
    "id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "author_id" TEXT,
    "body" TEXT NOT NULL,
    "timecode" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_token_key" ON "deliveries"("token");

-- CreateIndex
CREATE INDEX "deliveries_project_id_idx" ON "deliveries"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_versions_delivery_id_number_key" ON "delivery_versions"("delivery_id", "number");

-- CreateIndex
CREATE INDEX "delivery_notes_version_id_idx" ON "delivery_notes"("version_id");

-- AddForeignKey
ALTER TABLE "delivery_versions" ADD CONSTRAINT "delivery_versions_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "delivery_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
