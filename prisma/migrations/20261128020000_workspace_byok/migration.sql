CREATE TABLE "WorkspaceIntegration" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "revision" TEXT NOT NULL,
    "encryptedPrimary" TEXT NOT NULL,
    "encryptedSecondary" TEXT,
    "nextSyncAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("userId")
);

CREATE INDEX "WorkspaceIntegration_status_nextSyncAt_idx" ON "WorkspaceIntegration"("status", "nextSyncAt");

CREATE TABLE "WorkspaceDocument" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "url" TEXT,
    "occurredAt" TIMESTAMP(3),
    "passedToAgent" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("userId", "provider", "kind", "externalId")
);

CREATE INDEX "WorkspaceDocument_userId_provider_kind_passedToAgent_idx" ON "WorkspaceDocument"("userId", "provider", "kind", "passedToAgent");
CREATE INDEX "WorkspaceDocument_userId_provider_kind_contentHash_idx" ON "WorkspaceDocument"("userId", "provider", "kind", "contentHash");
CREATE INDEX "WorkspaceDocument_search_idx" ON "WorkspaceDocument" USING GIN (to_tsvector('simple', "title" || ' ' || "body"));
