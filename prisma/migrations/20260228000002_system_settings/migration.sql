CREATE TABLE "SystemSettings" (
  "id" TEXT NOT NULL DEFAULT 'singleton',
  "generalDriveFolderId" TEXT,
  PRIMARY KEY ("id")
);
INSERT INTO "SystemSettings" ("id") VALUES ('singleton') ON CONFLICT DO NOTHING;
