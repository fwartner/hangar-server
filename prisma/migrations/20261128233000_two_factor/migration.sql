-- Two-factor sign-in.
ALTER TABLE "users" ADD COLUMN "totp" TEXT,
ADD COLUMN "totp_pending" TEXT,
ADD COLUMN "backup_codes" JSONB NOT NULL DEFAULT '[]';
