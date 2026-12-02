# Analytics store database objects

The analytics store lives in this environment's own `platform_*` database, in the
schemas `analytics_meta`, `analytics_dim`, `analytics_fact`, `analytics_agg` and
`analytics_api` (spec `docs/superpowers/specs/2026-12-01-analytics-store-design.md`).
It never touches MagnetOS's database or the "magnet" analytics database. Prisma
manages only `public` and doesn't see these schemas.

| Path | What |
|---|---|
| `bootstrap-roles.sql` | Roles. Run **once per environment by a superuser** (psql). |
| `migrations/NNNN_name.sql` | Forward-only SQL, applied in order by `migrate.ts`. Never edit an applied file (checksums are verified); add a new one. No `BEGIN`/`COMMIT` inside a file: the runner wraps each file in a transaction. |
| `migrate.ts` | The runner. Refuses non-`platform_*` databases and PostgreSQL < 15. Ledger: `analytics_meta.migrations`. Recreates the identity views after the migrations. |
| `views/*.sql` | `analytics_meta.client` and `analytics_meta.source`, `security_barrier` views over the app tables (writer and reader only). Not migrations: dropped before every `prisma migrate deploy` and recreated after, so analytics migrations must not depend on them. |

## Roles

Grants and RLS policies are written against **NOLOGIN group roles**, so the same
migrations work in every environment:

| Group role | Used by |
|---|---|
| `analytics_writer` | fetch worker: writes dim/fact/agg and the meta status tables; no access to `analytics_api` |
| `analytics_reader` | platform team reads |
| `analytics_tenant` | anything an agency user can trigger; subject to RLS; `USAGE` on `analytics_meta` (to call the tenancy function) but no `SELECT` there |
| `analytics_backup` | `pg_dump`, read-only |

Each environment has its own **login roles**, members of those groups
(operations design §5.1): `analytics_<env>_writer`, `analytics_<env>_reader`,
`analytics_<env>_tenant`, `analytics_<env>_backup`. The backup login is created
`BYPASSRLS` directly (that attribute isn't inherited through membership). Each
login gets `statement_timeout` and `idle_in_transaction_session_timeout` on the
role and `CONNECT` on `platform_<env>`.

Migrations never `CREATE ROLE` (the migration role can't); they only create
schemas/objects and grant to the group roles. If the group roles are missing,
`0001_schemas.sql` stops with a message pointing here, and the deploy fails.

Grants go on parent tables only. Default privileges in the analytics schemas give
new tables (monthly partitions included) **no** privileges except `SELECT` for
`analytics_backup` (pg_dump copies each leaf). Default privileges apply to objects
created by the role that ran `0001`, so keep running analytics migrations and
`ensure_partitions()` as the same migration role.

## Bootstrap: platform_dev (Jom, on VPS 1)

1. Copy the script to the VPS (from the repo root on the dev machine):

   ```bash
   scp analytics-db/bootstrap-roles.sql root@145.79.0.25:/tmp/bootstrap-roles.sql
   ```

2. On VPS 1, generate four passwords (hex, so they need no URL escaping), run the
   script as the `postgres` superuser against `platform_dev`, then store the
   passwords in Vaultwarden:

   ```bash
   chmod 644 /tmp/bootstrap-roles.sql
   W=$(openssl rand -hex 24); R=$(openssl rand -hex 24); T=$(openssl rand -hex 24); B=$(openssl rand -hex 24)
   sudo -u postgres psql -d platform_dev -v env=dev \
     -v writer_pw="$W" -v reader_pw="$R" -v tenant_pw="$T" -v backup_pw="$B" \
     -f /tmp/bootstrap-roles.sql
   printf 'analytics_dev_writer %s\nanalytics_dev_reader %s\nanalytics_dev_tenant %s\nanalytics_dev_backup %s\n' "$W" "$R" "$T" "$B"
   unset W R T B; rm /tmp/bootstrap-roles.sql
   ```

   The script ends by listing the `analytics_*` roles: four NOLOGIN groups and
   four `analytics_dev_*` logins, only `analytics_dev_backup` with `rolbypassrls = t`.
   If `pg_hba.conf` names roles explicitly, add the `analytics_dev_*` logins to the
   line the dev machine connects through and run `SELECT pg_reload_conf();`
   (a reload, not a restart).

3. On the dev machine, add to `.env` (same host and port as `DATABASE_URL`):

   ```env
   ANALYTICS_WRITER_URL="postgresql://analytics_dev_writer:<writer pw>@145.79.0.25:5432/platform_dev"
   ANALYTICS_READER_URL="postgresql://analytics_dev_reader:<reader pw>@145.79.0.25:5432/platform_dev"
   ANALYTICS_TENANT_URL="postgresql://analytics_dev_tenant:<tenant pw>@145.79.0.25:5432/platform_dev"
   ```

   The backup login's password is for the backup cron only, not the app.

4. Apply the analytics migrations (as the migration role, `MIGRATE_DATABASE_URL`
   or else `DATABASE_URL`) and run the role tests:

   ```bash
   npx tsx analytics-db/migrate.ts
   ANALYTICS_TEST_DATABASE_URL="<DATABASE_URL value>" ANALYTICS_WRITER_URL=... ANALYTICS_READER_URL=... \
     ANALYTICS_TENANT_URL=... npm run test:analytics-roles
   ```

Staging and prod: the same steps with `-d platform_staging -v env=staging` (or
`prod`), run **before the first deploy that includes analytics migrations**
(otherwise `prisma/deploy-migrate.ts` fails the deploy at `0001`), and the three
URLs set on the Railway service.

Re-running the script is safe: it creates nothing twice and resets the four login
passwords (that is also how to rotate them). Passwords are psql variables only;
with `log_statement = all` the server log would record them, so check that
setting first. CI runs the same script as its container's superuser with env `ci`.

## Deploys

`prisma/deploy-migrate.ts` (Railway `preDeployCommand`) takes the advisory lock,
drops the identity views, runs `prisma migrate deploy` (Postgres refuses to alter a
column a view uses), then `runAnalyticsMigrations` on the same connection, which
recreates the views. If Prisma fails, the views are restored before the deploy
fails. `npx tsx analytics-db/migrate.ts` takes the same lock.

## Partitions and security (C2)

- `analytics_meta.ensure_partitions(p_from date default null)` creates the current
  month plus 3 ahead (UTC) for every partitioned table in `analytics_fact`, plus
  earlier months back to `p_from` (at most 24 months) for a backfill. It is
  `SECURITY DEFINER`, so leaves are always owned by the migration role whichever
  role calls it; the writer may execute it (the daily job). Leaves get SELECT for
  `analytics_backup` only. There is no DEFAULT partition.
- A new client table in dim/fact/agg must call
  `SELECT analytics_meta.secure_table('schema.table');` in its migration
  (grants, forced RLS, the three policies). `npm run test:analytics-schema` fails otherwise.
- Tenant policies read `client_key = ANY ((SELECT analytics_meta.tenant_client_keys())::int[])`:
  the scalar subquery runs once per query; the cast makes `ANY` take the array
  form (without it, `ANY ((SELECT ...))` parses as a subquery and fails).
