-- CreateEnum
CREATE TYPE "WorkKind" AS ENUM ('BLOG_POST', 'SOCIAL_POST', 'GBP_POST', 'REVIEW_REPLY', 'SEO_FIX', 'PHOTO');

-- CreateTable
CREATE TABLE "ClientWorkItem" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "doneOn" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientWorkItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientPlan" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientWorkHidden" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "kind" "WorkKind" NOT NULL,
    "refId" TEXT NOT NULL,
    "hiddenById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientWorkHidden_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientWorkItem_clientAccountId_doneOn_idx" ON "ClientWorkItem"("clientAccountId", "doneOn");

-- CreateIndex
CREATE UNIQUE INDEX "ClientPlan_clientAccountId_key" ON "ClientPlan"("clientAccountId");

-- CreateIndex
CREATE INDEX "ClientWorkHidden_clientAccountId_idx" ON "ClientWorkHidden"("clientAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientWorkHidden_kind_refId_key" ON "ClientWorkHidden"("kind", "refId");

-- AddForeignKey
ALTER TABLE "ClientWorkItem" ADD CONSTRAINT "ClientWorkItem_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientPlan" ADD CONSTRAINT "ClientPlan_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientWorkHidden" ADD CONSTRAINT "ClientWorkHidden_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
