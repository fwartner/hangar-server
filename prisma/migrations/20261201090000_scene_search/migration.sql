-- CreateTable
CREATE TABLE "asset_scenes" (
    "asset_id" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "times" DOUBLE PRECISION[],
    "vectors" BYTEA NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_scenes_pkey" PRIMARY KEY ("asset_id")
);

-- AddForeignKey
ALTER TABLE "asset_scenes" ADD CONSTRAINT "asset_scenes_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
