-- Video editor: the agent may search the project's client Drive folder during runs.
ALTER TABLE "VideoProject" ADD COLUMN "clientDriveFolderId" TEXT;
ALTER TABLE "VideoSource" ADD COLUMN "pickedByAgent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "VideoRun" ADD COLUMN "driveCalls" INTEGER NOT NULL DEFAULT 0;
