-- CreateTable
CREATE TABLE "AnalyticsSnapshot" (
    "id" TEXT NOT NULL,
    "magnetClientId" INTEGER NOT NULL,
    "feature" TEXT NOT NULL,
    "variant" TEXT NOT NULL DEFAULT '',
    "payload" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnalyticsSnapshot_magnetClientId_idx" ON "AnalyticsSnapshot"("magnetClientId");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsSnapshot_magnetClientId_feature_variant_key" ON "AnalyticsSnapshot"("magnetClientId", "feature", "variant");
