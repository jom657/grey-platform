-- The platform creates each client's Drive folder tree itself (drive.file).
-- Agency folder id per agency, and the grey account's root folder id.
ALTER TABLE "Agency" ADD COLUMN "driveFolderId" TEXT;
ALTER TABLE "SystemSettings" ADD COLUMN "platformDriveRootId" TEXT;
