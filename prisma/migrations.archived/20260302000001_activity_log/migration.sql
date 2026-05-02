CREATE TABLE "ActivityLog" (
  "id"           TEXT         NOT NULL,
  "projectId"    TEXT         NOT NULL,
  "subprojectId" TEXT,
  "taskId"       TEXT,
  "userId"       TEXT         NOT NULL,
  "type"         TEXT         NOT NULL,
  "metadata"     TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id"),
  CONSTRAINT "ActivityLog_projectId_fkey"
    FOREIGN KEY ("projectId")    REFERENCES "Project"("id")    ON DELETE CASCADE  ON UPDATE CASCADE,
  CONSTRAINT "ActivityLog_subprojectId_fkey"
    FOREIGN KEY ("subprojectId") REFERENCES "Subproject"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ActivityLog_taskId_fkey"
    FOREIGN KEY ("taskId")       REFERENCES "Task"("id")       ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ActivityLog_userId_fkey"
    FOREIGN KEY ("userId")       REFERENCES "User"("id")       ON DELETE CASCADE  ON UPDATE CASCADE
);

CREATE INDEX "ActivityLog_projectId_createdAt_idx"
  ON "ActivityLog"("projectId", "createdAt");

CREATE INDEX "ActivityLog_subprojectId_createdAt_idx"
  ON "ActivityLog"("subprojectId", "createdAt");
