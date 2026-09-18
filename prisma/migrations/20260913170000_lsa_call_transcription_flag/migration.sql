-- Add callTranscription (idempotent: column may already exist in the shared DB).
ALTER TABLE "LsaAutomationConfig" ADD COLUMN IF NOT EXISTS "callTranscription" BOOLEAN NOT NULL DEFAULT false;
