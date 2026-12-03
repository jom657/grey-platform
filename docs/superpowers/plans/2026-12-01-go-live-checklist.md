# Go-live checklist

Gates switch-over. Nothing in "Switch-over day" starts until every row in "Before Phase C" and "Before go-live" is done. Sources: operations design (`docs/superpowers/specs/2026-12-01-platform-operations-design.md`, "ops §") and parity design §9 (`2026-12-01-grey-client-parity-design.md`).

Runbooks (follow these, don't repeat them here): [db-roles-and-network](../../runbooks/db-roles-and-network.md), [secret-rotation](../../runbooks/secret-rotation.md), [failed-migration](../../runbooks/failed-migration.md).

**No staging deploy (Jom, 2026-12-02).** Railway deploys `main` only, to `platform-prod` / `platform_prod`. CI on `staging` and `main` (and branch protection on `main`) is the gate. Rows below that mention staging as a deploy are done on prod in its pre-launch window instead. First-deploy steps: setup runbook Step 9 and operations design §3a.

Rules that hold throughout:
- Pre-launch prod is disposable (ops §6). Until a backup target exists and one restore is tested, prod holds only what can be redone: Magnet's account connections and an analytics backfill. No real team work (projects, tasks, client data entry) goes into prod before backups run.
- Prod stays `OUTBOUND_MODE=off` until switch-over day. The one exception is `ANALYTICS_FETCH=on`, which only reads and sends nothing. It starts **unset** on the first deploy and is turned on only after `npm run analytics:smoke` passes.
- Switch-over moves no data from MagnetOS. It changes domains, OAuth redirect URIs, webhooks and `OUTBOUND_MODE=live`.
- Never connect to the MagnetOS database. Never push to `upstream`.

## Before Phase C

Slow approvals and base infrastructure. Start the approvals now: they have long lead times.

| Item | How to verify | Owner | Done |
|---|---|---|---|
| Postgres version confirmed (16.15 on 2026-12-01) | `psql -h <DB_HOST> -c "show server_version;"` shows 16.x; CI uses `postgres:17`, so check no 17-only SQL is in migrations | Jom | |
| First push runs CI green | GitHub Actions tab: tsc, lint, test, build, migrations and drift check all pass on the first push | Claude | |
| Railway "wait for CI" on for `platform-prod` (the only service; it deploys `main`) | Railway service settings, Deploys: "Wait for CI" is enabled and the branch is `main`. Branch protection on `main` requires CI | Jom | |
| Prod database bootstrapped by a superuser | Per db-roles-and-network §1e "Prod": `platform_prod_*` roles, `platform_prod` owned by `platform_prod_migrate`, `vector` and `pg_trgm` in `extensions` (`select extname, extnamespace::regnamespace from pg_extension;`), grants, and `analytics-db/bootstrap-roles.sql` run once with `-v env=prod` (`select rolname from pg_roles where rolname like 'analytics\_prod\_%';` lists writer, reader, tenant, backup) | Jom | |
| Pre-deploy command set, with `MIGRATE_DATABASE_URL` | Railway shows the one `preDeployCommand` (migrate deploy, then analytics runner) and `MIGRATE_DATABASE_URL` is the `platform_prod_migrate` login (required: the web role can't migrate). `ANALYTICS_WRITER_URL`, `ANALYTICS_READER_URL`, `ANALYTICS_TENANT_URL` set; `ANALYTICS_FETCH` unset. The first deploy applies every migration | Claude | |
| First admin created without the seed | `railway ssh`, `npm run admin:create -- --email <addr> --name <name>`; the printed password is in Vaultwarden; sign-in works. `select count(*) from "User";` shows only the admins created this way (no `password123` demo users, no demo clients) | Jom | |
| Google OAuth app published to "In production" | Google Cloud console, OAuth consent screen: status "In production", not "Testing" (Testing tokens expire after 7 days). Ops §11a | Jom | |
| Google OAuth verification submitted for the sensitive scopes | Console shows "Verification in progress" or "Verified". Ops §11a | Jom | |
| Restricted Gmail scopes: verified, or send-only plus inbox reading off for all agencies | Either the console shows restricted-scope verification and the CASA assessment done, or the app requests send-only Gmail scopes and Inbox → Email Tasks is off. Ops §11a | Jom | |
| Google Business Profile API access requested | Request submitted in the project's GBP API access form; approval email saved. Ops §11a | Jom | |
| Meta developer app under team.marketing submitted for review | Meta app dashboard shows "In review" or "Live". Parity §9 | Jom | |
| Grey Google Ads manager account created and Ads API developer token (Basic access) applied for | Ads API Center shows the token status. Parity §9 | Jom | |
| YouTube OAuth client created in the team.marketing Google Cloud project | Client ID exists in the console. Parity §9 | Jom | |
| Grey account `info@team.marketing` hardened | Hardware-key 2-step verification on; a second super-admin exists; recovery email and phone documented in Vaultwarden (ops §10). Open the Vaultwarden entry and the Workspace admin security page | Jom | |
| Backup storage target chosen | Decision recorded: Backblaze B2, Cloudflare R2, or VPS 2 after freeing disk (ops §6). Target bucket or path exists: list it (for example `rclone lsd <remote>:<bucket>` or `ls` on the VPS 2 folder) and it responds | Jom | |
| Secrets escrowed in Vaultwarden | Vaultwarden has entries for `AGENT_ENCRYPTION_KEYS`, every `platform_*` database password, `AUTH_SECRET`, `CRON_SECRET`. Compare against the Railway env of each service. Ops §5.2 | Jom | |
| Database network and TLS applied per the runbook | `ufw status` lists only Railway's static egress IPs (from the static IP setting, a Railway Pro feature; see the runbook) and the VPS; `pg_hba.conf` has one `hostssl ... scram-sha-256` line per database and role and no `trust` or `md5`; a client with `sslmode=verify-full` and `PGSSLROOTCERT` connects. Runbook: db-roles-and-network | Jom | |
| Dev-tunnel `pg_hba` rule applied | Only `host platform_dev,platform_shadow platform_dev_web,platform_dev_migrate 127.0.0.1/32 scram-sha-256` for dev | Jom | |
| `REVOKE CONNECT ... FROM PUBLIC` applied on every database | `select datname, datacl from pg_database where datname like 'platform_%';` shows no PUBLIC grant. From the dev tunnel, a connection to `platform_staging` and `platform_prod` is refused | Jom | |
| Per-env roles exist with timeouts | `\du+` and `select rolname, rolconfig from pg_roles where rolname like 'platform\_%' or rolname like 'analytics\_%';` show `statement_timeout` and `idle_in_transaction_session_timeout` on each role | Jom | |
| Connection budget checked | `show max_connections;` returns the expected value per the runbook (100 on 2026-12-01), checked against the ops §5.3 table, MagnetOS pool included | Jom | |
| Redis settings verified on Railway Redis | `redis-cli config get maxmemory-policy` returns `noeviction`; `config get appendonly` returns `yes`. Prod. Ops §9 | Jom | |
| `/api/health` works as the Railway healthcheck and follows Redis | `curl https://<prod-host>/api/health` returns OK. While prod is pre-launch, restart its Redis: health turns 503 during the outage and 200 again by itself afterwards (no service restart), and the analytics-fetch worker keeps taking jobs (`redis-options.ts`: capped backoff, never gives up) | Claude | |

## Before go-live

Prod is in the pre-launch window: `OUTBOUND_MODE=off`. Magnet connects its own accounts, the smoke fetch passes, then `ANALYTICS_FETCH=on` and the backfill runs.

| Item | How to verify | Owner | Done |
|---|---|---|---|
| Backups running | On VPS 1: `ls -lt /var/backups/platform/ \| head -2` shows last night's `pg_dump -Fc` of `platform_prod`. At the target, list the newest object and compare: `rclone lsl <remote>:<bucket>/platform --max-depth 1 \| sort -k2,3 \| tail -1` (size, date, time, name). The name, size and timestamp must match the local file (same size to the byte, within minutes). 30-day rotation in place (ops §6) | Jom | |
| One restore tested | Restore the latest dump into a scratch database (or `platform_staging`); row counts of key tables match; the app boots against it and decrypts a stored token with the escrowed key | Jom | |
| Backup dead-man check set | Healthchecks.io check for the backup job exists; skip one run on purpose and confirm the alert arrives | Jom | |
| Uptime check on prod | UptimeRobot or Better Stack monitors `/api/health`; pause the service for a minute and confirm the email and phone push arrive. Ops §7 | Jom | |
| Healthchecks dead-man checks for analytics fetch, retention and partition monitor | Healthchecks.io dashboard lists each check as "up" after its latest run | Jom | |
| Sentry receiving errors from app and workers | Trigger a test error on prod (pre-launch); it appears in Sentry within a minute | Claude | |
| VPS 1 disk alerts at 80 % and 90 %, plus memory and I/O wait | Hostinger panel alerts or the cron that pings Healthchecks; check the alert settings screen. Disk is below the 70 % move trigger (`df -h`) | Jom | |
| Slow-query log on the app roles | `show log_min_duration_statement;` as an app role returns 500ms | Jom | |
| Grey Ads Basic-access limit checked | Estimated nightly 30-day and weekly 90-day pulls for all Ads clients (batched per manager account) sit under half the daily operation limit; if not, Standard access applied for. Ops §10 | Jom | |
| Magnet's accounts connected in prod on its agency page | Agency page shows Google, Ads manager, Gmail, Meta and CallRail as connected. **HighLevel is not connected yet** (it waits for switch-over: its refresh tokens are single-use and would break live MagnetOS). Ops §11 | Jom | |
| Grey account reconnected after the scope change; `Agency.replyToEmail` set per agency | Grey connection shows the new scopes; each agency row has a reply-to | Jom | |
| Smoke fetch passed before fetching was turned on | With Magnet's logins connected and `ANALYTICS_FETCH` still unset: `railway ssh`, `npm run analytics:smoke` exits 0 with a GSC, GA4, Ads, LSA and GBP source each checked ("shape check: pass"), and each printed total matches the source's own UI for that day. Exit 1 (unexpected response shape) blocks `ANALYTICS_FETCH=on`: a wrong shape would be backfilled as months of false zeros that the watermark never re-asks for (final review I-2). Only then set `ANALYTICS_FETCH=on` | Jom | |
| Analytics backfill complete (`ANALYTICS_FETCH=on`) | Backfill status shows every Magnet client at full history (Search Console 16 months); no failed fetch jobs; dead-man checks green | Claude | |
| Pre-launch notifications cancelled | Direct sends are refused and dropped in `off`, but task and comment notifications **do** queue: they are written to `EmailQueue` as PENDING with no outbound-mode check, and the first live digest would send all of them, however old, in the agency's name (final review I-5). Before step 1 of switch-over, count them (`select type, count(*) from "EmailQueue" where status = 'PENDING' group by 1;`) and cancel the pre-launch rows (mark them so the digest skips them, or delete them), or ship the I-5 fix that skips enqueueing in `off`. Also decide how pre-launch clients get the portal welcome they never received (I-6). Ops §11 | Claude | |
| Magnet's WhatsApp number is FULL | After connecting Magnet's WhatsApp (Whapi) on its agency page, a platform admin sets it to FULL ("Let the team run it"). Until then Magnet's groups are read only: no sends, `/task` or pin (Task B0) | Jom | |
| Magnet's Whapi webhook repointed | Before the platform takes MagnetOS's domain, Magnet's Whapi channel webhook points at its agency URL (`/api/whatsapp/webhook/agency/<connectionId>?t=...`, shown on the WhatsApp card). The old `/api/whatsapp/webhook` returns 410 (Task B0) | Jom | |
| Team email sender works | Grey `PlatformConnection` is connected; a team sign-in code and a digest arrive from `info@team.marketing` (prod with `OUTBOUND_MODE=test` and the team addresses on the allowlist, or at switch-over). Break-glass sign-in path tested. Ops §11b | Jom | |
| No real team work in prod | Prod has no projects, tasks or client data entry made by hand. If any exists, confirm backups have been running since before it was entered | Jom | |
| Rollback written and readable | The "Rollback" section below is current and Jom has read it | Jom | |
| Tests green on the release commit | `npx tsc --noEmit`, `npm run lint`, `npm test` and the CI run on the commit being released | Claude | |

## Switch-over day

Order matters. MagnetOS keeps running untouched the whole time. Write down each old value before changing it, so rollback is a copy-paste.

Order, and why: (1) turn the platform live and prove it healthy while nothing points at it, (2) repoint OAuth redirect URIs, (3) repoint webhooks one at a time, (4) point the domain last. Until step 2 the platform receives nothing from outside, so being live early can't process a half-moved event. Each webhook has one URL, so at any moment an event goes to exactly one system: MagnetOS until its row is done, the platform after. **Accepted brief window:** between step 1 and the last webhook, both systems are live and both run their own schedulers. A scheduled job could run on each for a few minutes. We accept it because the platform sends nothing automatic to agency end clients, Magnet's own clients are the only overlap, and keeping MagnetOS in `live` is what makes rollback trivial. Don't leave this window open overnight. The opposite gap (a webhook hitting the platform while it is still `off`) can't happen, because step 1 comes first.

| Item | How to verify | Owner | Done |
|---|---|---|---|
| Before touching anything, record the current webhook URLs, domains and redirect URIs | A note in Vaultwarden lists every old value | Jom | |
| 1. `OUTBOUND_MODE=live` and `ANALYTICS_MAINT_URL` set on `platform-prod`, then health verified | Railway env shows `live` and the maintenance login (analytics retention, VACUUM and ANALYZE run only in live); redeploy; startup log shows live mode and schedulers started; `curl https://<railway-prod-host>/api/health` returns OK (Railway's own host, the domain isn't moved yet) | Jom | |
| 2. Google OAuth redirect URIs: first confirm which OAuth client MagnetOS uses (check MagnetOS's `GOOGLE_CLIENT_ID` against the Google Cloud console). The platform uses the separate team.marketing client, so MagnetOS sign-in must not break. **Add** the platform callback URIs to the platform's client alongside the existing ones. Remove old URIs only after the domain has moved (step 4), and only on a client MagnetOS no longer uses | OAuth client in the Google Cloud console lists both old and new callback URLs; sign in with Google on the Railway prod host completes, and MagnetOS sign-in still works | Jom | |
| 3a. WhatsApp (Whapi) webhook repointed | Whapi channel settings show the platform URL; send a test message and see it in the platform | Jom | |
| 3b. CallRail webhook repointed | CallRail integration settings show the platform URL; a test call or lead arrives | Jom | |
| 3c. Stripe webhook repointed | Stripe dashboard webhook endpoint shows the platform URL; "Send test webhook" returns 2xx | Jom | |
| 3d. GHL webhooks repointed | GHL marketplace app and workflow webhooks show the platform URL | Jom | |
| 3e. n8n webhooks repointed | Each n8n workflow's webhook or HTTP node points at the platform URL; run one workflow | Jom | |
| 4. Platform domain points at `platform-prod` | `curl -I https://<platform-domain>/api/health` returns 200 from the prod service | Jom | |
| HighLevel connected in prod | Magnet's HighLevel locations authorized for the platform's app now, after the webhooks moved. Connection shows healthy | Jom | |
| First live send checked | One real, expected send (for example a team digest from `info@team.marketing`) arrives. Agency end clients got nothing automatic. Run on `platform_prod` (read-only): `select q."createdAt", q.type, q.status, u.email, ca."businessName", ca."agencyId" from "EmailQueue" q join "User" u on u.id = q."userId" join "_ProjectClients" pc on pc."B" = u.id join "Project" p on p.id = pc."A" join "ClientAccount" ca on ca.id = p."clientAccountId" where ca."agencyId" <> 'agency_magnet' and q."createdAt" > '<go-live timestamp>';` Zero rows expected. (`_ProjectClients` is Prisma's join table for `User.clientOf` / `Project.clients`; A = Project, B = User. Confirm with `\d "_ProjectClients"`.) Also check the outbound log for sends to those clients; CallRail lead alerts are the only allowed exception | Jom | |
| Watch for the first hour | Sentry quiet; uptime check green; no refusal spikes in the outbound log | Jom | |

### Rollback

MagnetOS was never changed, so rollback is only pointing things back.
1. Set `OUTBOUND_MODE=off` on `platform-prod` and redeploy. Nothing more is sent.
2. Repoint each webhook (Whapi, CallRail, Stripe, GHL, n8n) back to MagnetOS, using the old values recorded above.
3. Repoint the Google OAuth redirect URIs and the domain back.
4. Disconnect HighLevel in the platform and reauthorize it in MagnetOS if its token stopped working (single-use refresh tokens).
5. MagnetOS carries on as before. Fix the platform, then try again.

## After go-live

| Item | How to verify | Owner | Done |
|---|---|---|---|
| MagnetOS still untouched and running until a deliberate decision to retire it | Its jobs and webhooks are quiet; the platform handles all traffic. Don't switch it off in the first week | Jom | |
| Backups ran after launch | Dead-man check green; fresh dump in `/var/backups/platform/` and at the target each morning for a week | Jom | |
| Monthly scrubbed restore into `platform_staging` scheduled | Calendar entry exists; first drill done (ops §3, §6) | Jom | |
| Move triggers watched monthly | VPS 1 disk under 70 %, I/O wait under 20 %, analytics detail under 50 GB, first paying agency beyond Magnet. If MagnetOS is switched off, plan restarts and pgBackRest (ops §2) | Jom | |
| Online-migration conventions now apply | New migrations use lock timeout, batched backfills, `NOT VALID`/`VALIDATE` and single-statement `CONCURRENTLY` files. A failed one follows the failed-migration runbook (ops §4) | Claude | |
| Slow log reviewed weekly | Look at the Postgres slow-query log for the app roles | Jom | |
| OAuth approvals still pending are tracked | Meta review, Ads Standard access, Gmail restricted-scope verification: each has an owner and a date | Jom | |
| Secret rotation scheduled yearly | Calendar entry for the encryption key and database passwords. Runbook: secret-rotation | Jom | |
