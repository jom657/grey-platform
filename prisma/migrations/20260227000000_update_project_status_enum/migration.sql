-- Update ProjectStatus enum: rename values and add new ones
-- DRAFT -> ONBOARDING, WORKING -> IN_PROGRESS, REVIEW -> IN_REVIEW
-- Keep COMPLETED, add CANCELED

-- Step 1: Drop column default (required before type change)
ALTER TABLE "Project" ALTER COLUMN "status" DROP DEFAULT;

-- Step 2: Create new enum type with updated values
CREATE TYPE "ProjectStatus_new" AS ENUM ('ONBOARDING', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED', 'CANCELED');

-- Step 3: Update existing column data, mapping old values to new ones
ALTER TABLE "Project"
  ALTER COLUMN "status" TYPE "ProjectStatus_new"
  USING (
    CASE "status"::text
      WHEN 'DRAFT'      THEN 'ONBOARDING'::"ProjectStatus_new"
      WHEN 'WORKING'    THEN 'IN_PROGRESS'::"ProjectStatus_new"
      WHEN 'REVIEW'     THEN 'IN_REVIEW'::"ProjectStatus_new"
      WHEN 'COMPLETED'  THEN 'COMPLETED'::"ProjectStatus_new"
      ELSE 'ONBOARDING'::"ProjectStatus_new"
    END
  );

-- Step 4: Drop old enum type and rename new one
DROP TYPE "ProjectStatus";
ALTER TYPE "ProjectStatus_new" RENAME TO "ProjectStatus";

-- Step 5: Re-add column default using the new enum value
ALTER TABLE "Project" ALTER COLUMN "status" SET DEFAULT 'ONBOARDING'::"ProjectStatus";
