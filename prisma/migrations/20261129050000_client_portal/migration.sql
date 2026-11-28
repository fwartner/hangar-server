-- Client portal: the client's contact signs in with a magic link and sees every delivery for the client.
ALTER TABLE "clients" ADD COLUMN "portal" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "portal_links" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "portal_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "portal_links_hash_key" ON "portal_links"("hash");
CREATE INDEX "portal_links_client_id_idx" ON "portal_links"("client_id");
ALTER TABLE "portal_links" ADD CONSTRAINT "portal_links_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
