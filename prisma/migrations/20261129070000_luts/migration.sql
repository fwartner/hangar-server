-- Viewing LUTs per colour profile, uploaded by admins.
CREATE TABLE "luts" (
    "profile" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "cube" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "luts_pkey" PRIMARY KEY ("profile")
);
