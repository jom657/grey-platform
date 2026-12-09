# Platform operations: server, deploys, network, secrets, monitoring, backups

Status: design, 2026-12-01, written after an independent principal DevOps/database review of the whole system. Companion to `2026-12-01-platform-data-scalability-design.md`, `2026-12-01-analytics-store-design.md` and `2026-12-01-grey-client-parity-design.md`; on operational matters this document wins, and it supersedes `2026-11-28-platform-infrastructure-security-design.md` where they differ.

Constraints: one part-time engineer; budget-conscious; target 100 agencies / ~2,000 clients over ~3 years; no MagnetOS data ever (CLAUDE.md).

## 1. Decisions (Jom, 2026-12-01)

1. **Database server:** the platform's databases are **new `platform_*` databases on VPS 1's existing Postgres server** (the one that also serves MagnetOS until switch-over). No new server now. Jom: "why not just create a new database? I don't want to create and setup a new one. We don't have enough time."
2. **Backups:** designed ready, **not running until Jom picks a storage target** ("Decide later"). See §6 for the risk this carries.
3. **Magnet Marketing is a regular agency:** it connects its own Google, Ads, Gmail, Meta and HighLevel accounts on its agency page like any agency; the server-setting ("house") logins and every house-only code path are removed.

## 2. Consequences of the shared server, and when to move

Sharing the server with live MagnetOS means, until the platform moves:
- **No server restarts or preload changes:** no point-in-time recovery (needs `archive_mode`), no `pg_stat_statements`, no TimescaleDB. The designs use the no-restart alternatives (slow-query log, per-session `auto_explain`, plain partitioning).
- **Shared disk, memory, I/O, WAL and `max_connections`** with MagnetOS. Hence: the analytics backfill is throttled (max 2 concurrent, off-hours), pools are small and counted (§5.3), and the 2,000-client scale test does **not** run on VPS 1 (§8).
- **Move triggers** (whichever comes first): MagnetOS is switched off (then the server is ours and restarts/preloads become possible); VPS 1 disk > 70 % or sustained I/O wait > 20 %; analytics detail > 50 GB; the first real agency beyond Magnet goes live with paid clients. Moving is `pg_dump`/restore of the `platform_*` databases to a dedicated instance plus connection-string changes; nothing in the code depends on co-location.

## 3. Environments

| Env | Database (VPS 1) | App | Data |
|---|---|---|---|
| Development | `platform_dev` (+ `platform_shadow` for Prisma) | `npm run dev` on the engineer's machine, connecting **through an SSH tunnel** | demo seed + canary agencies; never real client data |
| Staging | `platform_staging` (database only) | **none**: no Railway staging deploy (Jom, 2026-12-02). The `staging` branch is a CI gate, not a deploy | demo seed + canary agencies; never real OAuth grants, never MagnetOS data |
| Production | `platform_prod` (created empty) | Railway service `platform-prod` (own Redis), deploys `main` only | Magnet Marketing onboarded here first, then other agencies |

**No staging deploy (Jom, 2026-12-02).** Railway deploys `main` only, to `platform_prod`. Flow: feature branch → merged into `staging` locally → push `origin/staging` (CI) → PR `staging` → `main` → merge when CI is green. Until switch-over prod is empty, `OUTBOUND_MODE=off` and every webhook still points at MagnetOS, so prod doubles as the pre-launch test environment. Wherever this document or the runbooks say "staging" for a Railway service, read "prod in its pre-launch window".

### 3a. First prod deploy (order)

1. Superuser (Jom), once: roles, `platform_prod`, extensions, analytics roles with `env=prod`, CONNECT locked down (`docs/runbooks/db-roles-and-network.md` §1e "Prod").
2. Railway `platform-prod` variables: `DATABASE_URL` (web role), **`MIGRATE_DATABASE_URL`** (migrate role, required: it owns the database), `ANALYTICS_WRITER_URL`, `ANALYTICS_READER_URL`, `ANALYTICS_TENANT_URL`, `PGSSLROOTCERT`, `REDIS_URL`, `OUTBOUND_MODE=off`, **`ANALYTICS_FETCH` unset**. `ANALYTICS_MAINT_URL` can wait for switch-over (maintenance runs only in live).
3. Merge to `main` → the pre-deploy step migrates the empty database → `/api/health` 200.
4. First admin: `railway ssh` into the service, `npm run admin:create -- --email <addr> --name <name>`; store the printed password in Vaultwarden. Never `npm run db:seed` on prod.
5. Connect Magnet's logins on its agency page and its clients' data sources.
6. `npm run analytics:smoke` in the container: one real fetch per kind (GSC, GA4, Ads, LSA, GBP), loads nothing, must exit 0; compare its totals with each source's UI.
7. Set `ANALYTICS_FETCH=on` (redeploy): the pre-launch backfill starts.

- Analytics lives **inside each environment's database** in its own schemas (`analytics_*`, see the analytics design), not in a separate database: one database per environment to create, back up and connect to.
- Parity comes from the same Docker image, same migrations, same env-var names; once backups exist, a monthly **scrubbed restore of prod into `platform_staging`** (tokens, secrets and personal fields removed by a script) doubles as the restore drill.
- **Magnet's real connections go on prod only.** Dev and `platform_staging` use test accounts so a token refresh there can never invalidate prod's grants.

## 4. Deploys, migrations and CI

- **CI (GitHub Actions, free tier) on every push and PR:** a `postgres:17` service container; `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`; Prisma migrations applied to the service container; `prisma migrate diff` drift check (only allow-listed raw-SQL objects may differ); analytics SQL migrations applied to the same container; the tenant/RLS integration suites (`TENANT_TEST_DATABASE_URL` and the analytics tests point at the CI container, never VPS 1).
- **CI is the gate** (no staging deploy): CI runs on pushes to `staging` and `main` and on PRs; branch protection on `main` requires it.
- **Railway:** deploys `main` only; "wait for CI" on; one `preDeployCommand` that runs, in order and under a Postgres advisory lock, `prisma migrate deploy` then the analytics migration runner. A failing migration fails the deploy and the old version keeps serving.
- **Before launch** (prod empty) migrations are plain and transactional. **After launch** the online-migration conventions in the scalability design §3.10 apply (lock timeout, batched backfills, `NOT VALID`/`VALIDATE`, single-statement `CONCURRENTLY` files).
- **Runbook: a migration that failed or timed out** (`docs/runbooks/failed-migration.md`): inspect `_prisma_migrations`, fix forward, `prisma migrate resolve --rolled-back|--applied`, redeploy. Without it the next deploy is wedged.
- **Rollback** = redeploy the previous image (schema changes are additive before contract steps) and fix forward; restoring data is the backups' job (§6).

## 5. Network, secrets and connections

### 5.1 Database network
- Postgres listens on the public interface only behind **`ufw` allowing Railway's static egress IPs** (Railway Pro) and the VPS itself; everything else is dropped. Development connects through an **SSH tunnel** (no home IP in the allowlist).
- **TLS with verification:** a private CA signs the server certificate; clients use `sslmode=verify-full` with the CA in `PGSSLROOTCERT` (Railway env), so a man-in-the-middle can't impersonate the server.
- **`pg_hba.conf`:** one `hostssl <db> <role> <railway-ip>/32 scram-sha-256` line per database and role; for the dev tunnel, `host platform_dev,platform_shadow platform_dev_web,platform_dev_migrate 127.0.0.1/32 scram-sha-256` only (tunnelled connections arrive from localhost); no `trust`, no `md5`. `REVOKE CONNECT ON DATABASE … FROM PUBLIC` on every database and `GRANT CONNECT` only to that environment's roles, so a wrong `.env` on the dev machine can't reach staging or prod.
- **Roles:** per environment, `platform_<env>_web`, `platform_<env>_migrate`, `analytics_<env>_writer`, `analytics_<env>_reader`, `analytics_<env>_tenant` (see the analytics design), each with its own password, `statement_timeout` and `idle_in_transaction_session_timeout` set on the role.

### 5.2 Secrets
- All secrets live in Railway env (per service) and are **escrowed in the team password manager (Vaultwarden) now**: every database password, `AUTH_SECRET`, `CRON_SECRET`, and above all **`AGENT_ENCRYPTION_KEY`** (without it, a restored database's OAuth tokens and credentials can't be decrypted).
- **Fresh keys for the platform:** nothing is copied from MagnetOS, so the platform generates its own `AGENT_ENCRYPTION_KEY` (the infra spec's "same key as MagnetOS" no longer applies).
- **Key versioning:** ciphertexts are prefixed with a key id (`k1:`); a new key is added as `k2`, new writes use it, a background job re-encrypts old rows, then `k1` is retired. Rotation procedure in `docs/runbooks/secret-rotation.md` (database passwords, `AUTH_SECRET`, encryption key, OAuth client secrets).

### 5.3 Connection budget (VPS 1, shared until the move)
| Consumer | Max connections |
|---|---|
| Platform prod app (single process) | 10 |
| Platform staging app | 0 (no staging deploy) |
| Analytics writer + readers (prod) | 4 + 2 |
| Migrations / admin | 2 |
| MagnetOS (until switch-over) | its current pool |
| Superuser reserve | 3 |
Checked against `show max_connections;` before go-live and before any new instance.

## 6. Backups (designed ready; not running until a target is chosen)

- **Who dumps, where:** a cron on VPS 1 runs `pg_dump -Fc` as a dedicated login role created `BYPASSRLS` by a superuser (the attribute isn't inherited from `analytics_backup` membership; read-only grants; forced-RLS tables can't be dumped otherwise), writes to `/var/backups/platform/` on VPS 1, then ships the file to the chosen target and pings its dead-man check.
- **Design:** pgBackRest is the target (point-in-time recovery, RPO ≤ 5 min, RTO ≤ 4 h) once the platform is on a server it can restart (§2). Until then, on the shared server: nightly `pg_dump -Fc` of `platform_prod` (whole database, analytics schemas included) with 30-day rotation, plus the encryption key escrow (§5.2). RPO 24 h, RTO ~2 h at launch sizes.
- **Storage target:** Jom to choose; options and costs: Backblaze B2 / Cloudflare R2 (~$1.50–5 / month for ~100 GB; survives losing Hostinger), or VPS 2 after freeing disk (no cost; same provider).
- **Risk while undecided (stated plainly):** until a target is chosen, **nothing is backed up**. Losing VPS 1's disk or a bad migration would lose all platform data; analytics older than what Google returns (Search Console: 16 months) could never be rebuilt. The plan's go-live checklist (Task O4) blocks switch-over until a target is set and one restore has been tested. **Pre-launch prod is disposable:** until a backup target exists, prod holds only what can be redone (Magnet's account connections and an analytics backfill that can be re-fetched); no real team work (projects, tasks, client data entry) goes into prod before backups run.
- **Restore drill:** monthly scrubbed restore into staging (§3), with a dead-man check (§7) that alerts if the backup job doesn't report.

## 7. Monitoring and alerting for one person

Alerts must work when the app is down and when `OUTBOUND_MODE=off`, so they don't depend on the app sending them:
- **`/api/health`** (DB `select 1` + Redis `PING`, no auth, no data) as the Railway healthcheck.
- **External uptime check** (free tier, e.g. UptimeRobot / Better Stack) on `/api/health` for prod → email + phone push. It is the alarm for a Redis outage too: health is 503 while Redis is down and 200 again once the connections reconnect by themselves (they retry forever with a capped backoff; workers resume without a restart).
- **Dead-man switches** (Healthchecks.io free tier): the nightly analytics fetch, retention, backups (when running) and the partition monitor each ping on success; a missed ping alerts.
- **Errors:** Sentry free tier for the app and workers.
- **Server:** VPS 1 disk alerts at 80 % and 90 %, memory and I/O wait (Hostinger panel alerts or a 5-line cron that pings Healthchecks with the numbers).
- **Database:** `log_min_duration_statement = 500ms` on the app roles; weekly look at the slow log.
- App-level Discord alerts (fetch failures, reconciliation, drift) stay, but are a convenience, never the only signal.

## 8. Capacity and the scale test

- Capacity budget: main database a few GB in year one; analytics ~75 GB at 2,000 clients (analytics design §1). Checked monthly against VPS 1 free disk; the move trigger in §2 fires before it gets tight.
- **The scale test never runs on VPS 1.** It runs on the engineer's machine in Docker (`postgres:17`) with a 1/10 sample (main DB at full size is small; analytics at 1/10 = ~40 M rows), with results extrapolated and recorded.

## 9. Redis (BullMQ)

- Required in production; the app **fails its healthcheck without it** (no silent inline fallback in prod; the inline fallback remains only for local development).
- Railway Redis settings verified at setup: `maxmemory-policy noeviction` (BullMQ requirement) and AOF persistence on.
- Jobs are re-derivable: analytics re-plans from database watermarks, notification and retention jobs are idempotent, so a Redis loss costs at most one cycle.

## 10. Single points of failure (accepted, with mitigation)

| SPOF | Mitigation |
|---|---|
| VPS 1 (database) | backups (§6), move triggers (§2); RTO ~2 h from dump |
| The grey Google account `info@team.marketing` (GBP, GA4, Search Console, Ads for every grey client) | Google Workspace account with hardware-key 2-step verification, a second super-admin, recovery email/phone documented in Vaultwarden; agencies encouraged to connect their own accounts |
| Grey Ads developer token | confirm the Basic-access daily operation limit covers nightly 30-day and weekly 90-day re-pulls for all Ads clients (batch per manager account with GAQL), apply for Standard access when within 50 % of the limit |
| Single app instance | acceptable at this scale; the multi-instance work is designed (scalability §3.7) and triggered, not built |

## 11. Go-live with history

Prod starts empty and Search Console only keeps 16 months, so Magnet's analytics history must be fetched **before** go-live: prod runs in a pre-launch window with `OUTBOUND_MODE=off` and, once the smoke fetch has passed (§3a step 6; a wrong response shape would otherwise be backfilled as months of false zeros that the watermark never re-asks for), `ANALYTICS_FETCH=on` (a narrow exception: only the analytics fetch queue runs; it only reads from Google/Meta/CallRail and sends nothing), Magnet connects its accounts, and the backfill completes before switch-over.
- **Don't break live MagnetOS during the window:** HighLevel refresh tokens rotate and are single-use, so if Magnet's HighLevel locations are authorized for the same app in MagnetOS and the platform, one breaks. HighLevel is connected in the platform **only at switch-over** (or through a separate HighLevel app). Google, Meta and CallRail grants are independent per OAuth client/API key, so connecting them early doesn't affect MagnetOS.
- **Notifications do pile up (final review I-5):** in `off`, direct sends are refused at the send layer and dropped, but task and comment notifications are still written to `EmailQueue` as PENDING, and the first live digest would send every one of them, however old, in the agency's name. Switch-over must cancel the pre-launch PENDING rows first (go-live checklist), or the enqueue must skip in `off`. Welcome emails refused in the window are not re-sent (I-6).

**Agency agents carve-out.** Like `ANALYTICS_FETCH`, `AGENTS=on` outside `live` starts only the `agency-agent` worker (portal agent chat on the sidecar): no scheduler, no sender. Agent runs read client data and write deliverables inside the platform; the one outbound write allowed is saving a deliverable to Drive (`reason: "agent-deliverable"`). Email, WhatsApp, WordPress, GBP and the rest stay refused under `off`/`test`. Concurrency is in-process (single instance), so the worker is not scaled out.

## 11a. OAuth app approvals (long lead times, start now)

The team.marketing Google OAuth client carries every agency's Gmail, GBP, Ads, GA and Search Console grants:
- **Publish the app to "In production"** (in "Testing", refresh tokens expire after 7 days) and complete **Google OAuth verification** for the sensitive scopes.
- **Restricted Gmail scopes** (reading mail for Inbox → Email Tasks) need verification plus an annual third-party security assessment (CASA). If that's too heavy, request send-only Gmail scopes for every agency (Magnet included) and keep Inbox → Email Tasks off until verification is done; there is no separate Magnet mailbox path and no server-setting Gmail.
- **Google Business Profile API access** is a separate approval request for the project.
- Meta app review and the Ads API developer token (parity design §9) are the other two.

## 11b. Team email sender

With the server-setting Gmail removed, **team email** (team notifications, digests, team sign-in codes) is sent by the grey `PlatformConnection` (`info@team.marketing`) with the platform's neutral name. If it's disconnected, team email isn't sent and the admin sees a banner; team sign-in uses the break-glass path (infra spec §7), so the team is never locked out.

## 12. Deliberately deferred (with triggers)

| Deferred | Trigger to build |
|---|---|
| Dedicated database server, pgBackRest PITR, `pg_stat_statements` | §2 move triggers |
| Separate worker service, PgBouncer, Redis pub/sub for live updates, leases | a second app instance is needed (sustained CPU > 70 % or p95 over budget after query fixes) |
| Moving uploads off the container disk to object storage | before the worker split (workers can't see the web service's volume) or when a backup target exists |
| Weekly analytics reconciliation, Citus/ClickHouse | analytics detail > 500 M rows or a reported number mismatch |
