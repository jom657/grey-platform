-- CreateTable
CREATE TABLE "PortalRunNow" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ranAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalRunNow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PortalRunNow_clientAccountId_tool_ranAt_idx" ON "PortalRunNow"("clientAccountId", "tool", "ranAt");

-- CreateIndex
CREATE INDEX "PortalRunNow_ranAt_idx" ON "PortalRunNow"("ranAt");

-- AddForeignKey
ALTER TABLE "PortalRunNow" ADD CONSTRAINT "PortalRunNow_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
