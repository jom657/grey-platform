-- CreateTable
CREATE TABLE "MuseKey" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenPrefix" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "lastUsedIp" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "MuseKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MuseAuditLog" (
    "id" TEXT NOT NULL,
    "keyId" TEXT,
    "projectId" TEXT,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "ip" TEXT,
    "durationMs" INTEGER NOT NULL,
    "idempotencyKey" TEXT,
    "responseBody" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MuseAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MuseKey_tokenHash_key" ON "MuseKey"("tokenHash");

-- CreateIndex
CREATE INDEX "MuseKey_projectId_idx" ON "MuseKey"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "MuseAuditLog_keyId_idempotencyKey_key" ON "MuseAuditLog"("keyId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "MuseAuditLog_projectId_createdAt_idx" ON "MuseAuditLog"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "MuseKey" ADD CONSTRAINT "MuseKey_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MuseKey" ADD CONSTRAINT "MuseKey_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
