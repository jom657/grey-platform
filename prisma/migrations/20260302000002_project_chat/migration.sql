-- Add new notification enum values (must run outside transaction in PostgreSQL)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CHAT_MENTION';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CHAT_REPLY';

-- ProjectMessage table
CREATE TABLE IF NOT EXISTS "ProjectMessage" (
  "id"        TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "authorId"  TEXT NOT NULL,
  "content"   TEXT NOT NULL,
  "replyToId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectMessage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectMessage_authorId_fkey"  FOREIGN KEY ("authorId")  REFERENCES "User"("id")    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "ProjectMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ProjectMessage_projectId_createdAt_idx" ON "ProjectMessage"("projectId", "createdAt");

-- ProjectMessageAttachment table
CREATE TABLE IF NOT EXISTS "ProjectMessageAttachment" (
  "id"           TEXT NOT NULL,
  "messageId"    TEXT NOT NULL,
  "filename"     TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "mimeType"     TEXT NOT NULL,
  "size"         INTEGER NOT NULL,
  "url"          TEXT NOT NULL,
  "driveFileId"  TEXT,
  "storageType"  TEXT NOT NULL DEFAULT 'local',
  CONSTRAINT "ProjectMessageAttachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectMessageAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ProjectMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- ProjectMessageReadCursor table
CREATE TABLE IF NOT EXISTS "ProjectMessageReadCursor" (
  "userId"     TEXT NOT NULL,
  "projectId"  TEXT NOT NULL,
  "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectMessageReadCursor_pkey" PRIMARY KEY ("userId", "projectId"),
  CONSTRAINT "ProjectMessageReadCursor_userId_fkey"    FOREIGN KEY ("userId")    REFERENCES "User"("id")    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectMessageReadCursor_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
