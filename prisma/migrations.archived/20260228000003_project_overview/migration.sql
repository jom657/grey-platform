CREATE TABLE "ProjectOverview" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "brandColors" TEXT,
  "brandFonts" TEXT,
  "brandNotes" TEXT,
  "onboardingNotes" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id"),
  CONSTRAINT "ProjectOverview_projectId_key" UNIQUE ("projectId"),
  CONSTRAINT "ProjectOverview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OverviewCredential" (
  "id" TEXT NOT NULL,
  "overviewId" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "url" TEXT,
  "username" TEXT,
  "password" TEXT,
  "notes" TEXT,
  "position" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("id"),
  CONSTRAINT "OverviewCredential_overviewId_fkey" FOREIGN KEY ("overviewId") REFERENCES "ProjectOverview"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OverviewChecklistItem" (
  "id" TEXT NOT NULL,
  "overviewId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "position" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("id"),
  CONSTRAINT "OverviewChecklistItem_overviewId_fkey" FOREIGN KEY ("overviewId") REFERENCES "ProjectOverview"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OverviewLink" (
  "id" TEXT NOT NULL,
  "overviewId" TEXT NOT NULL,
  "title" TEXT,
  "url" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("id"),
  CONSTRAINT "OverviewLink_overviewId_fkey" FOREIGN KEY ("overviewId") REFERENCES "ProjectOverview"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OverviewFile" (
  "id" TEXT NOT NULL,
  "overviewId" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "url" TEXT NOT NULL,
  "driveFileId" TEXT,
  "storageType" TEXT NOT NULL DEFAULT 'local',
  "uploadedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id"),
  CONSTRAINT "OverviewFile_overviewId_fkey" FOREIGN KEY ("overviewId") REFERENCES "ProjectOverview"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OverviewFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON UPDATE CASCADE
);
