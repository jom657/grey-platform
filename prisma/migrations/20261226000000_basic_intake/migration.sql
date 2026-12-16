ALTER TABLE "SystemSettings" ADD COLUMN "intakeCommonFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Agency" ADD COLUMN "intakeForm" JSONB;
ALTER TABLE "IntakeSubmission" ADD COLUMN "questions" JSONB;
ALTER TABLE "IntakeSubmission" ADD COLUMN "clientAccountId" TEXT;
