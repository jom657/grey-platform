-- Change default email frequency from INSTANT to DAILY_DIGEST
ALTER TABLE "UserNotificationPreference" ALTER COLUMN "emailFrequency" SET DEFAULT 'DAILY_DIGEST';

-- Update all existing users who are still on INSTANT to DAILY_DIGEST
UPDATE "UserNotificationPreference" SET "emailFrequency" = 'DAILY_DIGEST' WHERE "emailFrequency" = 'INSTANT';
