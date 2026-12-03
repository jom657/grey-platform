# Runbook: a migration failed or timed out

Symptom: the Railway deploy fails in the pre-deploy step (`npx tsx prisma/deploy-migrate.ts`); the old version keeps serving. Every later deploy fails with `P3009 found failed migrations` until this is resolved.

1. **Read the log** of the failed deploy: the SQL error is printed by `prisma migrate deploy`. Note the migration name.
2. **Inspect state** (connect to the right `platform_*` database through the dev tunnel):
   `SELECT migration_name, started_at, finished_at, rolled_back_at, logs FROM _prisma_migrations WHERE finished_at IS NULL;`
3. **Decide what the failed migration left behind.** Migrations are transactional before launch, so normally nothing was applied. If it was a multi-statement or `CONCURRENTLY` file, check which statements ran (`\d table`, `\di`) and undo any partial change by hand.
4. **Mark it resolved:**
   - Nothing (or only undone changes) applied: `npx prisma migrate resolve --rolled-back <migration_name>`
   - You finished the change by hand so the schema matches: `npx prisma migrate resolve --applied <migration_name>`
5. **Fix forward:** edit the migration (only if it never succeeded anywhere) or add a new corrective migration. Run `npx tsx prisma/check-drift.ts` locally.
6. **Redeploy.** `deploy-migrate` takes an advisory lock, so two deploys can't migrate at once; if one hangs, look for the holder in `pg_locks` / `pg_stat_activity`.
7. A rolled-back row stays in `_prisma_migrations` as history; that is fine. If you reuse the same migration name, delete the rolled-back row first.

Rollback of the app = redeploy the previous image. Data restore is the backups' job.
