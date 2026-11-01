-- Monthly Highlights: client brief, per-month reports, shared Google news.
CREATE TYPE "HighlightStatus" AS ENUM ('DRAFTING', 'READY', 'FAILED', 'APPROVED');

CREATE TABLE "ClientReportBrief" (
    "id" TEXT NOT NULL,
    "magnetClientId" INTEGER NOT NULL,
    "goal" TEXT,
    "strategy" TEXT,
    "roadblocks" TEXT,
    "notes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientReportBrief_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MonthlyHighlight" (
    "id" TEXT NOT NULL,
    "magnetClientId" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "status" "HighlightStatus" NOT NULL DEFAULT 'DRAFTING',
    "facts" JSONB,
    "paragraphs" JSONB,
    "edited" JSONB,
    "error" TEXT,
    "teamNote" TEXT,
    "draftedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyHighlight_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "IndustryUpdate" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IndustryUpdate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientReportBrief_magnetClientId_key" ON "ClientReportBrief"("magnetClientId");
CREATE UNIQUE INDEX "MonthlyHighlight_magnetClientId_month_key" ON "MonthlyHighlight"("magnetClientId", "month");
CREATE INDEX "MonthlyHighlight_month_status_idx" ON "MonthlyHighlight"("month", "status");
CREATE UNIQUE INDEX "IndustryUpdate_month_key" ON "IndustryUpdate"("month");
