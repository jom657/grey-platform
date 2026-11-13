-- SEO Utils import, part 1: map grids (docs/superpowers/specs/2026-11-13-seo-utils-import-design.md).
-- Additive only: new enums and tables.

-- CreateEnum
CREATE TYPE "SeoUtilsKind" AS ENUM ('GRID', 'AI', 'INDEXING');

-- CreateEnum
CREATE TYPE "SeoUtilsLinkStatus" AS ENUM ('SUGGESTED', 'CONFIRMED', 'IGNORED');

-- CreateTable
CREATE TABLE "SeoUtilsLink" (
    "id" TEXT NOT NULL,
    "kind" "SeoUtilsKind" NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "clientAccountId" TEXT,
    "status" "SeoUtilsLinkStatus" NOT NULL DEFAULT 'SUGGESTED',
    "suggestedReason" TEXT,
    "keywordCount" INTEGER NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeoUtilsLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoUtilsLinkChange" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromClientId" TEXT,
    "toClientId" TEXT,
    "fromStatus" "SeoUtilsLinkStatus" NOT NULL,
    "toStatus" "SeoUtilsLinkStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeoUtilsLinkChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MapGridRun" (
    "id" TEXT NOT NULL,
    "snapshotId" INTEGER NOT NULL,
    "reportId" INTEGER NOT NULL,
    "ranAt" TIMESTAMP(3) NOT NULL,
    "gridSize" INTEGER NOT NULL,
    "pointCount" INTEGER NOT NULL,
    "points" JSONB NOT NULL,
    "competitors" JSONB NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MapGridRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MapGridKeyword" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "avgRank" DOUBLE PRECISION NOT NULL,
    "top3" INTEGER NOT NULL,
    "top10" INTEGER NOT NULL,
    "found" INTEGER NOT NULL,
    "ranks" JSONB NOT NULL,

    CONSTRAINT "MapGridKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoUtilsSync" (
    "kind" TEXT NOT NULL,
    "cursor" TEXT,
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),

    CONSTRAINT "SeoUtilsSync_pkey" PRIMARY KEY ("kind")
);

-- CreateIndex
CREATE INDEX "SeoUtilsLink_clientAccountId_kind_status_idx" ON "SeoUtilsLink"("clientAccountId", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SeoUtilsLink_kind_sourceKey_key" ON "SeoUtilsLink"("kind", "sourceKey");

-- CreateIndex
CREATE INDEX "SeoUtilsLinkChange_linkId_createdAt_idx" ON "SeoUtilsLinkChange"("linkId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MapGridRun_snapshotId_key" ON "MapGridRun"("snapshotId");

-- CreateIndex
CREATE INDEX "MapGridRun_reportId_ranAt_idx" ON "MapGridRun"("reportId", "ranAt");

-- CreateIndex
CREATE UNIQUE INDEX "MapGridKeyword_runId_keyword_key" ON "MapGridKeyword"("runId", "keyword");

-- AddForeignKey
ALTER TABLE "SeoUtilsLinkChange" ADD CONSTRAINT "SeoUtilsLinkChange_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "SeoUtilsLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MapGridKeyword" ADD CONSTRAINT "MapGridKeyword_runId_fkey" FOREIGN KEY ("runId") REFERENCES "MapGridRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
