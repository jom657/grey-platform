// Postgres advisory lock key shared by every migration entry point
// (prisma/deploy-migrate.ts and analytics-db/migrate.ts), so a deploy and a
// manual analytics migration can never run at the same time.
export const DEPLOY_LOCK_KEY = 7_204_017_001;
