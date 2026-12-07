-- CreateTable
CREATE TABLE "ClientAccessLink" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "lastOpenedAt" TIMESTAMP(3),

    CONSTRAINT "ClientAccessLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientAccessItem" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'WAITING',
    "detail" TEXT,
    "adsCustomerId" TEXT,
    "doneAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "skippedByClient" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientAccessItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccessLink_tokenHash_key" ON "ClientAccessLink"("tokenHash");

-- CreateIndex
CREATE INDEX "ClientAccessLink_clientAccountId_idx" ON "ClientAccessLink"("clientAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccessItem_clientAccountId_item_key" ON "ClientAccessItem"("clientAccountId", "item");

-- AddForeignKey
ALTER TABLE "ClientAccessLink" ADD CONSTRAINT "ClientAccessLink_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientAccessItem" ADD CONSTRAINT "ClientAccessItem_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
