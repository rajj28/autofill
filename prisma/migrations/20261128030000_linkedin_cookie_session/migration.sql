-- CreateTable
CREATE TABLE "LinkedinSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT,
    "publicId" TEXT,
    "profileUrn" TEXT,
    "memberId" TEXT,
    "encryptedCookies" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LinkedinSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LinkedinSession_userId_key" ON "LinkedinSession"("userId");

-- CreateIndex
CREATE INDEX "LinkedinSession_expiresAt_idx" ON "LinkedinSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "LinkedinSession" ADD CONSTRAINT "LinkedinSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
