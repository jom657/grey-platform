# Runbook: database roles, network and TLS (VPS 1)

For the owner (Postgres superuser) to apply on VPS 1. The app login can't create roles, so nothing here runs from the app or CI. Design: operations design §5 (`docs/superpowers/specs/2026-12-01-platform-operations-design.md`) and scalability design §3.6.

Facts this runbook assumes: PostgreSQL **16** on VPS 1 (`145.79.0.25`), `max_connections = 100`, shared with **live MagnetOS until switch-over**. Every step below is reloadable (`pg_reload_conf()`); **nothing here needs a server restart**, and nothing may restart the server while MagnetOS runs on it.

Placeholders (never paste real secrets into this file, a ticket or chat):

| Placeholder | Meaning |
|---|---|
| `<env>` | `dev`, `staging` or `prod` |
| `<DB_HOST>` | DNS name clients use for VPS 1 (if they use the bare IP, the certificate's IP SAN covers it) |
| `<RAILWAY_PROD_IP_n>`, `<RAILWAY_STAGING_IP_n>` | Railway static egress IPs of `platform-prod` / `platform-staging` (Railway Pro → service → Settings → Networking → Static outbound IPs) |
| `<OLD_STAGING_LOGIN>` | the user in today's Railway `platform-staging` `DATABASE_URL`; kept working until section 6 retires it |
| `<CURRENT_OWNER>` | role that owns the objects in `platform_staging` / `platform_dev` today (`\dt` shows it) |

Passwords are set interactively with psql's `\password <role>` (scram-sha-256 hashed client-side, never in shell history or server logs) and stored straight into Vaultwarden.

---

## 0. Before you start

```sql
SHOW server_version;                 -- 16.x
SHOW max_connections;                -- 100
SHOW superuser_reserved_connections; -- usually 3
SHOW password_encryption;            -- must be scram-sha-256
SHOW ssl;                            -- note whether MagnetOS already uses TLS
SELECT datname, usename, client_addr, ssl, count(*)
FROM pg_stat_activity LEFT JOIN pg_stat_ssl USING (pid)
GROUP BY 1, 2, 3, 4 ORDER BY 1, 2;   -- who connects from where today (MagnetOS included)
```

Save that last result: steps 4 and 5 must keep every MagnetOS client working.

---

## 1. Roles (per environment)

| Role | Used by | `statement_timeout` | `idle_in_transaction_session_timeout` | `CONNECTION LIMIT` |
|---|---|---|---|---|
| `platform_<env>_web` | the app (`DATABASE_URL`). **Today** one process runs web, workers and schedules under this one role | **`5min` until the worker split**, then `15s` | `60s` | prod 12, staging 7, dev 5 |
| `platform_<env>_jobs` | separate worker service (`PROCESS_ROLE=worker`), only once the multi-instance design is built. Created now with `CONNECTION LIMIT 0` (can't log in, uses no budget) | `5min` | `60s` | `0` until the split, then 5 |
| `platform_<env>_migrate` | `prisma migrate` (`MIGRATE_DATABASE_URL` on Railway pre-deploy; dev runs it locally); owns the schema | `0` (none) | `60s` | 2 |

Pool sizes (`DB_POOL_MAX`) sit below each limit: prod 10, staging 5, dev 4 (set `DB_POOL_MAX=4` in the local `.env`; the default 10 would exceed the dev limit of 5).

**Why the web role is 5 min today:** the single app process also runs the in-process jobs (BullMQ workers, cron schedules), and they connect with the same `DATABASE_URL`. A 15 s limit on that role would kill existing long job queries. The 15 s web limit applies only once web runs as its own service and the jobs move to `platform_<env>_jobs`. At that split, run:

```sql
ALTER ROLE platform_<env>_web  SET statement_timeout = '15s';
ALTER ROLE platform_<env>_jobs CONNECTION LIMIT 5;
```

Analytics roles (`analytics_<env>_writer`, `analytics_<env>_reader`, `analytics_<env>_tenant`) and the backup role are created by the analytics-store and backup tasks, not here.

Run as superuser, once per environment (replace `<env>`; for `dev`, the databases are `platform_dev` **and** `platform_shadow`):

```sql
-- 1a. Login roles. No password yet: \password below.
CREATE ROLE platform_<env>_web     LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT CONNECTION LIMIT 12;
CREATE ROLE platform_<env>_jobs    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT CONNECTION LIMIT 0;  -- 5 at the worker split
CREATE ROLE platform_<env>_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT CONNECTION LIMIT 2;
-- staging: ALTER ROLE platform_staging_web CONNECTION LIMIT 7;   dev: ALTER ROLE platform_dev_web CONNECTION LIMIT 5;

-- 1b. Per-role timeouts (apply to every new session of that role).
-- web is 5min while one process runs web + jobs; 15s only after the worker split (see above).
ALTER ROLE platform_<env>_web     SET statement_timeout = '5min';
ALTER ROLE platform_<env>_jobs    SET statement_timeout = '5min';
ALTER ROLE platform_<env>_migrate SET statement_timeout = 0;
ALTER ROLE platform_<env>_web     SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE platform_<env>_jobs    SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE platform_<env>_migrate SET idle_in_transaction_session_timeout = '60s';

-- 1c. Slow-query log on the app roles (operations design §7; superuser-only setting).
ALTER ROLE platform_<env>_web  SET log_min_duration_statement = '500ms';
ALTER ROLE platform_<env>_jobs SET log_min_duration_statement = '500ms';

-- 1d. pgvector lives in the "extensions" schema.
ALTER ROLE platform_<env>_web     SET search_path = public, extensions;
ALTER ROLE platform_<env>_jobs    SET search_path = public, extensions;
ALTER ROLE platform_<env>_migrate SET search_path = public, extensions;
```

```
\password platform_<env>_web
\password platform_<env>_jobs
\password platform_<env>_migrate
```

### 1e. Databases, ownership and grants

**Prod, before the first deploy of `main`** (no staging deploy, Jom 2026-12-02: Railway deploys `main` to `platform_prod` from the start, so prod and the `platform_prod_*` roles exist now, not at switch-over; created empty, so the migrate role owns everything it creates). All of it as a superuser (Jom), in this order:

1. Section 1a–1d with `<env>` = `prod` (login roles, timeouts, search path), then `\password` for each.
2. Database, extensions, schema owner:

```sql
CREATE DATABASE platform_prod OWNER platform_prod_migrate;
\c platform_prod
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector  SCHEMA extensions;  -- superuser only (not a trusted extension)
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA extensions;  -- see the note below
ALTER SCHEMA public OWNER TO platform_prod_migrate;
```

   **pg_trgm note.** Migration `20261201161200_trgm_search` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions` as the migrate role, which has only USAGE on `extensions`. pg_trgm is a *trusted* extension on Postgres 13+ (checked on VPS 1, 16.15: `pg_available_extension_versions.trusted = true` for 1.3 to 1.6), so a non-superuser with CREATE on the database (the migrate role owns it) may install it: Postgres doesn't check CREATE on the target schema, and a trusted extension's script runs as the bootstrap superuser. It should therefore work without help, but that path was never exercised by a role with only USAGE on `extensions` (dev's role owns the schema), and a failure there leaves a failed Prisma migration (P3009) that blocks every later deploy until `prisma migrate resolve`. Pre-creating it here costs nothing and makes the migration's `IF NOT EXISTS` a no-op.

3. "Every environment" grants below, inside `platform_prod`.
4. Analytics login roles for prod, once (`analytics-db/README.md`; generate four passwords of 16+ characters straight into Vaultwarden):

```bash
# On VPS 1, with analytics-db/bootstrap-roles.sql copied there; as the superuser:
sudo -u postgres psql -d platform_prod -v env=prod -v writer_pw=... -v reader_pw=... -v tenant_pw=... -v backup_pw=... -f bootstrap-roles.sql
```

   (A leading space keeps the command out of bash history; or set the four values with `\set` inside an interactive `psql` and run `\i bootstrap-roles.sql`.)

   Without this run, migration 0001 still passes (the group roles exist cluster-wide from dev), but every `ANALYTICS_*_URL` login fails at runtime.

5. Section 1f for prod (`REVOKE CONNECT ... FROM PUBLIC`, `GRANT CONNECT` to the prod roles) and the prod lines in section 3 (`pg_hba.conf`) and section 4 (`ufw`).
6. Railway `platform-prod` variables: `DATABASE_URL` (`platform_prod_web`), **`MIGRATE_DATABASE_URL`** (`platform_prod_migrate`, Prisma TLS parameters as in section 2; required: the pre-deploy step needs the owner role), `ANALYTICS_WRITER_URL`, `ANALYTICS_READER_URL`, `ANALYTICS_TENANT_URL` (the logins from step 4), `PGSSLROOTCERT`, `DB_POOL_MAX=10`. `ANALYTICS_MAINT_URL` (the migrate login in node-postgres form) is needed only once maintenance runs, in live; set it before switch-over. Then the first-deploy order in the operations design §3a (first admin with `npm run admin:create`, smoke fetch, then `ANALYTICS_FETCH=on`).

**Staging / dev** (already exist; hand the objects to the migrate role). Do **not** use `REASSIGN OWNED BY <CURRENT_OWNER>`: it also moves databases that role owns, and `<CURRENT_OWNER>` may own MagnetOS's database. Change owners object by object, inside the platform database only:

```sql
\c platform_<env>
ALTER DATABASE platform_<env> OWNER TO platform_<env>_migrate;
ALTER SCHEMA public OWNER TO platform_<env>_migrate;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT format('ALTER TABLE %I.%I OWNER TO platform_<env>_migrate', schemaname, tablename) AS s
           FROM pg_tables WHERE schemaname = 'public'
  UNION ALL SELECT format('ALTER SEQUENCE %I.%I OWNER TO platform_<env>_migrate', schemaname, sequencename)
           FROM pg_sequences s WHERE schemaname = 'public'
             -- serial/identity sequences follow their table (ALTER SEQUENCE on them errors)
             AND NOT EXISTS (SELECT 1 FROM pg_depend d
                             WHERE d.objid = format('%I.%I', s.schemaname, s.sequencename)::regclass
                               AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'))
  UNION ALL SELECT format('ALTER VIEW %I.%I OWNER TO platform_<env>_migrate', schemaname, viewname)
           FROM pg_views WHERE schemaname = 'public'
  UNION ALL SELECT format('ALTER MATERIALIZED VIEW %I.%I OWNER TO platform_<env>_migrate', schemaname, matviewname)
           FROM pg_matviews WHERE schemaname = 'public'
  UNION ALL SELECT format('ALTER TYPE %I.%I OWNER TO platform_<env>_migrate', n.nspname, t.typname)
           FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c')
             AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.reltype = t.oid AND c.relkind <> 'c')
  UNION ALL SELECT format('ALTER FUNCTION %s OWNER TO platform_<env>_migrate', p.oid::regprocedure)
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE r.s;
  END LOOP;
END $$;
-- dev only, also: ALTER DATABASE platform_shadow OWNER TO platform_dev_migrate;
-- and repeat the ALTER SCHEMA / DO block inside platform_shadow (Prisma resets it).
```

**Every environment**, inside the database (`\c platform_<env>`):

```sql
GRANT USAGE ON SCHEMA public, extensions TO platform_<env>_web, platform_<env>_jobs;
GRANT USAGE ON SCHEMA extensions TO platform_<env>_migrate;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO platform_<env>_web, platform_<env>_jobs;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO platform_<env>_web, platform_<env>_jobs;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO platform_<env>_web, platform_<env>_jobs;
-- Objects future migrations create get the same grants:
ALTER DEFAULT PRIVILEGES FOR ROLE platform_<env>_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO platform_<env>_web, platform_<env>_jobs;
ALTER DEFAULT PRIVILEGES FOR ROLE platform_<env>_migrate IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO platform_<env>_web, platform_<env>_jobs;
ALTER DEFAULT PRIVILEGES FOR ROLE platform_<env>_migrate IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO platform_<env>_web, platform_<env>_jobs;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
```

### 1f. Who may connect to which database

By default every role may connect to every database. Lock each platform database to its own environment's roles, so a wrong `.env` on the dev machine can't reach staging or prod:

```sql
REVOKE CONNECT ON DATABASE platform_dev     FROM PUBLIC;
REVOKE CONNECT ON DATABASE platform_shadow  FROM PUBLIC;
REVOKE CONNECT ON DATABASE platform_staging FROM PUBLIC;

GRANT CONNECT ON DATABASE platform_dev, platform_shadow TO platform_dev_web, platform_dev_jobs, platform_dev_migrate;
GRANT CONNECT ON DATABASE platform_staging TO platform_staging_web, platform_staging_jobs, platform_staging_migrate;
-- Transition: today's staging login keeps working until Railway is switched (removed in section 6).
GRANT CONNECT ON DATABASE platform_staging TO <OLD_STAGING_LOGIN>;

-- Prod, before its first deploy (see 1e "Prod"):
REVOKE CONNECT ON DATABASE platform_prod    FROM PUBLIC;
GRANT CONNECT ON DATABASE platform_prod    TO platform_prod_web, platform_prod_jobs, platform_prod_migrate;
```
The same default lets the new platform roles connect to MagnetOS's database (they get no table rights there, but they can open a session). Closing that means `REVOKE CONNECT ON DATABASE <magnetos_db> FROM PUBLIC` **plus** an explicit `GRANT CONNECT` to every MagnetOS login seen in step 0 first; do it only with that list in hand, in a quiet hour, and watch MagnetOS's health right after. Optional until switch-over.
---

## 2. TLS with a private CA (`verify-full`)

On a trusted machine (not the VPS; the CA key never lives on a server):

```bash
# CA: 10 years. Store platform-db-ca.key in Vaultwarden (attachment) and delete the local copy.
openssl req -x509 -new -nodes -newkey rsa:4096 -sha256 -days 3650 \
  -subj "/CN=platform-db-ca" -keyout platform-db-ca.key -out platform-db-ca.crt

# Server certificate: SANs must match what clients put in the host (DNS name and/or IP).
openssl req -new -nodes -newkey rsa:2048 -subj "/CN=<DB_HOST>" -keyout server.key -out server.csr
printf "subjectAltName=DNS:<DB_HOST>,IP:145.79.0.25\nextendedKeyUsage=serverAuth\n" > san.ext
openssl x509 -req -in server.csr -CA platform-db-ca.crt -CAkey platform-db-ca.key -CAcreateserial \
  -days 825 -sha256 -extfile san.ext -out server.crt
openssl verify -CAfile platform-db-ca.crt server.crt
```

On VPS 1:

```bash
sudo install -o postgres -g postgres -m 0644 server.crt /etc/postgresql/16/main/platform-server.crt
sudo install -o postgres -g postgres -m 0600 server.key /etc/postgresql/16/main/platform-server.key
```

```sql
ALTER SYSTEM SET ssl = on;
ALTER SYSTEM SET ssl_cert_file = '/etc/postgresql/16/main/platform-server.crt';
ALTER SYSTEM SET ssl_key_file  = '/etc/postgresql/16/main/platform-server.key';
ALTER SYSTEM SET ssl_min_protocol_version = 'TLSv1.2';
SELECT pg_reload_conf();
SELECT name, setting, pending_restart FROM pg_settings WHERE name LIKE 'ssl%';  -- pending_restart must be false
```

**MagnetOS check first:** there is one server certificate for the whole server. If any MagnetOS client verifies the old certificate (`sslmode=verify-ca`/`verify-full` in its URL), swapping it breaks MagnetOS. `sslmode=require` / `prefer` / none keep working. Look at MagnetOS's `DATABASE_URL` before the reload.

App side:
- The CA **certificate** (not the key) is public. Commit it as `certs/platform-db-ca.crt` and add `COPY certs ./certs` to the `Dockerfile` in the same change.
- Railway (`platform-prod`; there is no staging deploy): `PGSSLROOTCERT=/app/certs/platform-db-ca.crt`. With it set, `src/lib/platform/db-pool.ts` sends `ssl: { ca, rejectUnauthorized: true }` (CA chain **and** host name checked) and ignores any `ssl*` parameters in the URL, so `DATABASE_URL` may stay a plain `postgresql://platform_<env>_web:<password>@<DB_HOST>:5432/platform_<env>`.
- `prisma migrate deploy` (the Prisma CLI, not node-postgres) reads TLS only from its URL. Give `MIGRATE_DATABASE_URL` Prisma's parameters: `postgresql://platform_<env>_migrate:<password>@<DB_HOST>:5432/platform_<env>?sslmode=require&sslcert=/app/certs/platform-db-ca.crt&sslaccept=strict` (Prisma's `sslcert` is the server CA; `strict` rejects an unverifiable certificate). The advisory-lock connection in `prisma/deploy-migrate.ts` uses the same CA through `db-pool.ts`. Before prod holds anything that matters, check that a deploy with a **wrong** CA file fails.
- Local development uses the SSH tunnel (section 4) and leaves `PGSSLROOTCERT` unset.

Verify from a machine with the CA (after section 3 allows it):

```bash
psql "host=<DB_HOST> dbname=platform_staging user=platform_staging_web sslmode=verify-full sslrootcert=platform-db-ca.crt" \
  -c "SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid();"
```

Renew the server certificate before day 825 (calendar reminder): new CSR, sign, install, `pg_reload_conf()`; clients don't change because the CA doesn't.

---

## 3. `pg_hba.conf`

`/etc/postgresql/16/main/pg_hba.conf`. First matching line wins: put these **above** any broader existing line, and do **not** delete MagnetOS's lines. No `trust`, no `md5` for platform databases.

Prerequisite: Railway static egress IPs are enabled on `platform-staging` (the old staging login must also come from them, or the reject lines below cut it off).

```
# --- platform: prod (Railway platform-prod static egress) — add before prod's first deploy ---
hostssl platform_prod    platform_prod_web,platform_prod_jobs,platform_prod_migrate          <RAILWAY_PROD_IP_1>/32    scram-sha-256
hostssl platform_prod    platform_prod_web,platform_prod_jobs,platform_prod_migrate          <RAILWAY_PROD_IP_2>/32    scram-sha-256
# --- platform: staging (Railway platform-staging static egress) ---
hostssl platform_staging platform_staging_web,platform_staging_jobs,platform_staging_migrate <RAILWAY_STAGING_IP_1>/32 scram-sha-256
hostssl platform_staging platform_staging_web,platform_staging_jobs,platform_staging_migrate <RAILWAY_STAGING_IP_2>/32 scram-sha-256
# --- TEMPORARY: today's staging login until Railway uses the new roles; removed in section 6 ---
# hostssl once section 2 (TLS) is live; plain "host" if TLS isn't live yet.
hostssl platform_staging <OLD_STAGING_LOGIN> <RAILWAY_STAGING_IP_1>/32 scram-sha-256
hostssl platform_staging <OLD_STAGING_LOGIN> <RAILWAY_STAGING_IP_2>/32 scram-sha-256
# --- platform: dev, only through the SSH tunnel (arrives from localhost) ---
host platform_dev,platform_shadow platform_dev_web,platform_dev_migrate 127.0.0.1/32 scram-sha-256
# --- platform: refuse everything else for platform databases ---
host    platform_dev,platform_shadow,platform_staging,platform_prod all 0.0.0.0/0 reject
host    platform_dev,platform_shadow,platform_staging,platform_prod all ::/0      reject
```

(One line per Railway IP; Railway lists one or more static IPs per service.) If `<OLD_STAGING_LOGIN>`'s stored password is still an MD5 hash (`SELECT rolpassword LIKE 'md5%' FROM pg_authid WHERE rolname = '<OLD_STAGING_LOGIN>';` is true), `scram-sha-256` rejects it: use `md5` on the temporary lines only, they go away in section 6. Then:

```sql
SELECT pg_reload_conf();
SELECT line_number, type, database, user_name, address, auth_method, error
FROM pg_hba_file_rules WHERE error IS NOT NULL OR 'platform_prod' = ANY(database) OR 'platform_dev' = ANY(database);
```

`error` must be empty on every row; a broken file is not loaded (the old rules stay). Superuser admin work keeps using the local socket (`sudo -u postgres psql`, a `local` line), which these `host` lines don't touch.

---

## 4. Firewall (`ufw`) and the dev tunnel

**MagnetOS warning:** the firewall is server-wide. Before denying 5432, every MagnetOS client address from step 0 must have its own `allow` line (or come from the VPS itself). If MagnetOS connects from Railway without static IPs, **do not** add the deny line until switch-over; keep the allow lines and `pg_hba` (section 3) as the control meanwhile.

If Postgres runs in Docker, Docker's iptables rules bypass `ufw`; check `docker ps` first (the packaged `postgresql` service is assumed here).

```bash
sudo ufw status numbered
sudo ufw allow OpenSSH                       # first, so you can't lock yourself out
sudo ufw allow from <RAILWAY_PROD_IP_1>    to any port 5432 proto tcp comment 'platform-prod'
sudo ufw allow from <RAILWAY_PROD_IP_2>    to any port 5432 proto tcp comment 'platform-prod'
sudo ufw allow from <RAILWAY_STAGING_IP_1> to any port 5432 proto tcp comment 'platform-staging'
sudo ufw allow from <RAILWAY_STAGING_IP_2> to any port 5432 proto tcp comment 'platform-staging'
# sudo ufw allow from <MAGNETOS_CLIENT_IP> to any port 5432 proto tcp comment 'magnetos'   # one per step-0 address
sudo ufw deny 5432/tcp                       # only after the MagnetOS check above
sudo ufw enable
sudo ufw status numbered                     # allows listed above the deny
```

No home or office IP is ever added. Development connects through SSH:

```bash
# On the dev machine; keep it open while working. Local port 15432 avoids a local Postgres.
ssh -N -L 15432:127.0.0.1:5432 <ssh_user>@145.79.0.25
```

Dev `.env`: `DATABASE_URL="postgresql://platform_dev_web:<password>@127.0.0.1:15432/platform_dev"`, `SHADOW_DATABASE_URL` the same with `platform_dev_migrate` and `platform_shadow`. For `prisma migrate dev`, run with `DATABASE_URL` pointing at `platform_dev_migrate` (the web role can't create tables). `PGSSLROOTCERT` stays unset (traffic is inside SSH).

---

## 5. Connection budget (operations design §5.3)

| Consumer | Pool / limit | Where it's set |
|---|---|---|
| Platform prod app (single process; from its first deploy) | 10 (role limit 12) | `DB_POOL_MAX=10`, `CONNECTION LIMIT` |
| Platform staging app | none (no staging deploy, Jom 2026-12-02) | — |
| Platform dev (tunnel) | 4 (role limit 5) | `DB_POOL_MAX=4` in local `.env` |
| `*_jobs` roles | **0** (`CONNECTION LIMIT 0` until the worker split; then 5 each, and the budget is redone) | `CONNECTION LIMIT` |
| Analytics writer + readers (prod) | 4 + 2 | analytics-store task |
| Migrations / admin (`*_migrate`) | 2 per environment | `CONNECTION LIMIT 2` |
| MagnetOS (until switch-over) | its current pool | step 0 count |
| Superuser reserve | 3 | `superuser_reserved_connections` |

Platform role limits, worst case:
- **Before switch-over** (prod pre-launch + dev; no staging deploy): prod 12 + dev 5 + analytics 6 + migrations 2 × 2 + reserve 3 = **30**, plus the temporary old staging login until section 6 if it still exists.
- **From switch-over**: prod 12 + staging 7 + dev 5 + analytics 6 + migrations 2 × 3 + reserve 3 = **39**, leaving ~61 of 100 for MagnetOS until it is switched off.

Re-check before go-live and before any new instance:

```sql
SHOW max_connections;
SELECT usename, datname, count(*) FROM pg_stat_activity GROUP BY 1, 2 ORDER BY 3 DESC;
SELECT rolname, rolconnlimit FROM pg_roles WHERE rolname LIKE 'platform\_%' OR rolname LIKE 'analytics\_%';
```

---

## 6. Verify (each environment)

```bash
# Right role, right database: works; shows the role's timeouts.
psql "<web URL>" -c "SELECT current_user, current_setting('statement_timeout'), current_setting('idle_in_transaction_session_timeout');"
# Wrong environment: must fail with "permission denied for database" (CONNECT revoked) or a pg_hba reject.
psql "postgresql://platform_dev_web:<password>@127.0.0.1:15432/platform_staging" -c "select 1"
# Web role can't change the schema:
psql "<web URL>" -c "CREATE TABLE should_fail(x int);"   # ERROR: permission denied for schema public
```

Then switch staging over and retire the old login:

1. Railway `platform-staging`: set `DATABASE_URL` (`platform_staging_web`), `MIGRATE_DATABASE_URL` (`platform_staging_migrate`), `PGSSLROOTCERT`, `DB_POOL_MAX=5`; deploy; check the pre-deploy migration step and `/api/health`.
2. Confirm nothing uses the old login any more: `SELECT count(*) FROM pg_stat_activity WHERE usename = '<OLD_STAGING_LOGIN>' AND datname = 'platform_staging';` is 0.
3. Remove the two **TEMPORARY** `<OLD_STAGING_LOGIN>` lines from `pg_hba.conf`, `SELECT pg_reload_conf();`, and `REVOKE CONNECT ON DATABASE platform_staging FROM <OLD_STAGING_LOGIN>;`.
4. Re-run the checks above.
