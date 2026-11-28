-- Client delivery options: downloads after approval, watermark, reminders, open tracking, one-time email codes.
ALTER TABLE "deliveries" ADD COLUMN "download_after_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "watermark" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "remind_days" INTEGER,
ADD COLUMN "opened_at" TIMESTAMP(3),
ADD COLUMN "reminded_at" TIMESTAMP(3),
ADD COLUMN "code_hash" TEXT,
ADD COLUMN "code_until" TIMESTAMP(3);
