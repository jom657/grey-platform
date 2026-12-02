-- Analytics roles bootstrap (analytics store design §7; operations design §5.1).
--
-- Run by a SUPERUSER with psql, once per environment, connected to that
-- environment's database. Idempotent: re-running creates nothing twice and
-- (re)sets the four login passwords, which is also how they are rotated.
-- Usage and the per-environment command: analytics-db/README.md.
--
--   psql -d platform_<env> -v env=<env> \
--        -v writer_pw=... -v reader_pw=... -v tenant_pw=... -v backup_pw=...
--        -f analytics-db/bootstrap-roles.sql
--
-- Creates:
--   NOLOGIN group roles (cluster-wide, shared by all environments; grants are
--   written against these): analytics_writer, analytics_reader,
--   analytics_tenant, analytics_backup.
--   LOGIN roles for this environment, each a member of one group:
--   analytics_<env>_writer, analytics_<env>_reader, analytics_<env>_tenant,
--   analytics_<env>_backup (created BYPASSRLS: the attribute isn't inherited
--   through membership, and pg_dump fails on forced-RLS tables without it).
-- Grants CONNECT on platform_<env> to the four login roles. Never grants
-- anything on MagnetOS's databases. Passwords come only from psql variables.

\set ON_ERROR_STOP on

\if :{?env}
\else
  \echo 'bootstrap-roles: missing -v env=<dev|staging|prod|ci>'
  \quit
\endif
\if :{?writer_pw}
\else
  \echo 'bootstrap-roles: missing -v writer_pw=...'
  \quit
\endif
\if :{?reader_pw}
\else
  \echo 'bootstrap-roles: missing -v reader_pw=...'
  \quit
\endif
\if :{?tenant_pw}
\else
  \echo 'bootstrap-roles: missing -v tenant_pw=...'
  \quit
\endif
\if :{?backup_pw}
\else
  \echo 'bootstrap-roles: missing -v backup_pw=...'
  \quit
\endif

-- psql doesn't substitute variables inside dollar-quoted DO bodies, so the
-- values travel as session-local settings and are cleared at the end.
SELECT set_config('analytics_bootstrap.env', :'env', false),
       set_config('analytics_bootstrap.writer_pw', :'writer_pw', false),
       set_config('analytics_bootstrap.reader_pw', :'reader_pw', false),
       set_config('analytics_bootstrap.tenant_pw', :'tenant_pw', false),
       set_config('analytics_bootstrap.backup_pw', :'backup_pw', false)
\gset bootstrap_ignored_

DO $$
DECLARE
  env  text := current_setting('analytics_bootstrap.env');
  db   text := 'platform_' || current_setting('analytics_bootstrap.env');
  grp  text;
  kind text;
  login text;
  pw   text;
  -- statement_timeout / idle_in_transaction_session_timeout per role (ops design §5.1).
  stmt_timeout text;
  idle_timeout text;
BEGIN
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'bootstrap-roles must be run by a superuser (BYPASSRLS on the backup login needs it)';
  END IF;
  IF env !~ '^[a-z][a-z0-9]{0,15}$' THEN
    RAISE EXCEPTION 'bootstrap-roles: env must be lowercase letters/digits (got %)', env;
  END IF;
  IF current_database() <> db THEN
    RAISE EXCEPTION 'bootstrap-roles: connect to % for env % (connected to %)', db, env, current_database();
  END IF;

  -- Group roles: NOLOGIN, no attributes. Grants and RLS policies name these.
  FOREACH grp IN ARRAY ARRAY['analytics_writer', 'analytics_reader', 'analytics_tenant', 'analytics_backup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = grp) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', grp);
      RAISE NOTICE 'created group role %', grp;
    END IF;
    EXECUTE format('ALTER ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', grp);
  END LOOP;

  -- Login roles for this environment.
  FOREACH kind IN ARRAY ARRAY['writer', 'reader', 'tenant', 'backup'] LOOP
    login := format('analytics_%s_%s', env, kind);
    grp := 'analytics_' || kind;
    pw := current_setting('analytics_bootstrap.' || kind || '_pw');
    IF length(pw) < 16 THEN
      RAISE EXCEPTION 'bootstrap-roles: % password must be at least 16 characters', kind;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = login) THEN
      EXECUTE format('CREATE ROLE %I LOGIN', login);
      RAISE NOTICE 'created login role %', login;
    END IF;
    EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT PASSWORD %L',
                   login, pw);
    IF kind = 'backup' THEN
      EXECUTE format('ALTER ROLE %I BYPASSRLS', login);
    ELSE
      EXECUTE format('ALTER ROLE %I NOBYPASSRLS', login);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_auth_members m
        JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles r ON r.oid = m.member
       WHERE g.rolname = grp AND r.rolname = login
    ) THEN
      EXECUTE format('GRANT %I TO %I', grp, login);
    END IF;

    stmt_timeout := CASE kind WHEN 'writer' THEN '15min' WHEN 'reader' THEN '60s' WHEN 'tenant' THEN '15s' ELSE '0' END;
    idle_timeout := CASE kind WHEN 'backup' THEN '0' ELSE '60s' END;
    EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', login, stmt_timeout);
    EXECUTE format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', login, idle_timeout);

    EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', db, login);
  END LOOP;
END $$;

-- Clear the passwords from the session.
SELECT set_config('analytics_bootstrap.writer_pw', '', false),
       set_config('analytics_bootstrap.reader_pw', '', false),
       set_config('analytics_bootstrap.tenant_pw', '', false),
       set_config('analytics_bootstrap.backup_pw', '', false)
\gset bootstrap_ignored_

\echo 'bootstrap-roles: done. Next: apply analytics migrations (npx tsx analytics-db/migrate.ts) as the migration role.'
SELECT r.rolname, r.rolcanlogin, r.rolbypassrls, g.rolname AS member_of
  FROM pg_roles r
  LEFT JOIN pg_auth_members m ON m.member = r.oid
  LEFT JOIN pg_roles g ON g.oid = m.roleid
 WHERE r.rolname LIKE 'analytics\_%'
 ORDER BY r.rolname;
