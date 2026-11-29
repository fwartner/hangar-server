-- What a Mac found in a clip (speech and pictures), for search.
CREATE TABLE "asset_analysis" (
    "asset_id" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "transcript" JSONB NOT NULL DEFAULT '[]',
    "labels" JSONB NOT NULL DEFAULT '[]',
    "text" TEXT NOT NULL DEFAULT '',
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "asset_analysis_pkey" PRIMARY KEY ("asset_id")
);
ALTER TABLE "asset_analysis" ADD CONSTRAINT "asset_analysis_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
