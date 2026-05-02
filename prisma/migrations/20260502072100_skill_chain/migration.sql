-- AlterEnum
ALTER TYPE "SkillType" ADD VALUE 'CHAIN';

-- AlterTable
ALTER TABLE "Skill" ADD COLUMN     "chainSteps" JSONB;
