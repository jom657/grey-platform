-- CreateEnum
CREATE TYPE "LsaLeadStatus" AS ENUM ('NEW', 'RESPONDED', 'BOOKED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "LsaMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "LsaMessageSource" AS ENUM ('LEAD', 'AUTO_REPLY', 'FOLLOWUP', 'MANUAL');

-- CreateTable
CREATE TABLE "LsaAutomationConfig" (
    "id" TEXT NOT NULL,
    "lsaCustomerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "businessName" TEXT,
    "businessInfo" TEXT,
    "replyInstructions" TEXT,
    "initialTemplate" TEXT NOT NULL,
    "followups" JSONB NOT NULL DEFAULT '[]',
    "afterHoursTemplate" TEXT,
    "noPhoneTemplate" TEXT,
    "businessHours" JSONB,
    "timezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "alertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sensitivity" INTEGER NOT NULL DEFAULT 50,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LsaAutomationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LsaLead" (
    "id" TEXT NOT NULL,
    "googleLeadId" TEXT NOT NULL,
    "lsaCustomerId" TEXT NOT NULL,
    "leadType" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "categoryId" TEXT,
    "serviceId" TEXT,
    "status" "LsaLeadStatus" NOT NULL DEFAULT 'NEW',
    "leadCreatedAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3),
    "nextFollowupAt" TIMESTAMP(3),
    "followupIndex" INTEGER NOT NULL DEFAULT 0,
    "sequenceComplete" BOOLEAN NOT NULL DEFAULT false,
    "feedbackSubmitted" BOOLEAN NOT NULL DEFAULT false,
    "rating" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LsaLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LsaMessage" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "direction" "LsaMessageDirection" NOT NULL,
    "source" "LsaMessageSource" NOT NULL,
    "body" TEXT NOT NULL,
    "googleConversationId" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LsaMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LsaAutomationConfig_lsaCustomerId_key" ON "LsaAutomationConfig"("lsaCustomerId");

-- CreateIndex
CREATE INDEX "LsaAutomationConfig_enabled_idx" ON "LsaAutomationConfig"("enabled");

-- CreateIndex
CREATE UNIQUE INDEX "LsaLead_googleLeadId_key" ON "LsaLead"("googleLeadId");

-- CreateIndex
CREATE INDEX "LsaLead_lsaCustomerId_status_idx" ON "LsaLead"("lsaCustomerId", "status");

-- CreateIndex
CREATE INDEX "LsaLead_status_nextFollowupAt_idx" ON "LsaLead"("status", "nextFollowupAt");

-- CreateIndex
CREATE INDEX "LsaMessage_leadId_sentAt_idx" ON "LsaMessage"("leadId", "sentAt");

-- AddForeignKey
ALTER TABLE "LsaMessage" ADD CONSTRAINT "LsaMessage_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "LsaLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
