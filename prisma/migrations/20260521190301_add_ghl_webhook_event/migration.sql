-- CreateTable
CREATE TABLE "GhlWebhookEvent" (
    "id" TEXT NOT NULL,
    "webhookId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "locationId" TEXT,
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "processError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GhlWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GhlWebhookEvent_webhookId_key" ON "GhlWebhookEvent"("webhookId");

-- CreateIndex
CREATE INDEX "GhlWebhookEvent_locationId_receivedAt_idx" ON "GhlWebhookEvent"("locationId", "receivedAt");

-- CreateIndex
CREATE INDEX "GhlWebhookEvent_eventType_receivedAt_idx" ON "GhlWebhookEvent"("eventType", "receivedAt");

-- CreateIndex
CREATE INDEX "GhlWebhookEvent_processedAt_idx" ON "GhlWebhookEvent"("processedAt");
