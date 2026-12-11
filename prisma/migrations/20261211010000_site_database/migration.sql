-- The database a member's website reads its projects from, read with their permission.
CREATE TABLE "SiteDatabase" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "encryptedUrl" TEXT NOT NULL,
    "allowedAt" TIMESTAMP(3) NOT NULL,
    "table" TEXT,
    "fields" JSONB,
    "entries" JSONB,
    "checkedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteDatabase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SiteDatabase_userId_key" ON "SiteDatabase"("userId");

ALTER TABLE "SiteDatabase" ADD CONSTRAINT "SiteDatabase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
