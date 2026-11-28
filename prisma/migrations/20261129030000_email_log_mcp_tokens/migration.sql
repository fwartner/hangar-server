-- Every email the server sends or fails to send; kept 90 days.
CREATE TABLE "email_log" (
    "id" SERIAL NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "email_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "email_log_created_at_idx" ON "email_log"("created_at");

-- Tokens made for AI assistants (MCP) are listed apart from signed-in devices and never expire for being idle.
ALTER TABLE "tokens" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'device';
