# Platform infrastructure, security and early switch-over

> **Superseded on data (Jom, 2026-12-01):** the switch-over moves no data from MagnetOS: no `pg_dump`/restore of MagnetOS's database or the magnet analytics DB. `platform_prod` starts empty and Magnet Marketing is onboarded fresh. See CLAUDE.md.
>
> **Superseded on operations (2026-12-01):** `2026-12-01-platform-operations-design.md` wins wherever they differ: platform databases are new `platform_*` databases on VPS 1's existing Postgres server (no separate Docker instance for now, §4d/§5 deferred to its move triggers); backups designed, not running until a target is chosen; a fresh `AGENT_ENCRYPTION_KEY` (nothing copied, so §6.1.2 doesn't apply); no restore into staging of MagnetOS data (§6.1.9, S5 void); the switch-over moves no data (S7.2 void) and is only domains, OAuth redirect URIs and webhooks; Magnet is a regular agency (no `magnetExecute` or house logins); monitoring basics from day one, not "at 10 agencies"; process role variable `PROCESS_ROLE`.

Status: draft for review (2026-11-28). Author: Jom + Claude. Companion to `2026-11-28-grey-label-platform-design.md` (the "grey-label spec"); where they disagree on timing, this document wins.

## 1. Why

The grey-label platform has to carry about 100 agencies and their clients (roughly 2,000 client businesses), and it holds client data including credential rows. Jom wants the servers, database, backups and security set up to recognised standards, but:

- **One person runs it** (Jom), a few hours a week at most.
- **Budget is near zero for now.** Use the two Hostinger VPSes we already pay for; managed services come later when agency revenue covers them.
- **One week.** The Magnet Marketing team, which already uses MagnetOS for its daily work, will do its **real work** on the platform by the end of this week. That is the first real test.

So the order is: a working, safe platform for Magnet's real work this week; agency features and the rest of the security baseline after; scaling and the off-site backup copy written down now and switched on when growth calls for it.

## 2. Goals, non-goals, anti-goals

**Goals (this week)**
1. By end of week the platform is production for Magnet Marketing: all of MagnetOS's data, scheduled jobs and webhooks run on it; the team works only in it.
2. MagnetOS is stopped but kept intact as the rollback.
3. The platform database has continuous, encrypted backups with point-in-time restore on the second VPS, and one restore has been tested, before switch-over.
4. The week-1 security minimum (§6.1) is in place.

**Goals (after switch-over, weeks 2+)**
5. Agency features from the grey-label plan (Tasks 3–8, then the Phase 2 portal) land on staging, pass their checks, then go to production.
6. Invite-only email-code sign-in replaces passwords (§7).
7. The rest of the security baseline (§6.2) lands before the first non-Magnet agency signs in.
8. A written "ready" phase (§9) says exactly what to switch on, and when, to reach 100 agencies.

**Non-goals (for now)**
- Managed database, Cloudflare R2 or any other paid infrastructure.
- Running more than one copy of the app (web/worker split, file storage move, connection pooler): written up in §9, not built.
- Authenticator-app two-factor; agencies' or team members' email security beyond what §7 covers.
- GDPR / HIPAA work: agencies and clients are US only for now; revisit if that changes.

**Anti-goals (failure even if it works)**
- MagnetOS and the platform both running automations for the same clients at any moment (duplicate posts, review replies, emails).
- Real work existing in two databases that later need merging.
- A switch-over with no tested backup of the platform database.
- Staging sharing a session secret with production (a staging login that works on production).
- Any agency seeing another agency's data (grey-label spec anti-goal, unchanged).

## Update 2026-11-28 (Jom's answers; these override the sections below where they differ)

- **Database for the build, for now:** new `platform_dev` and `platform_shadow` databases inside MagnetOS's existing Postgres on VPS 1 (Jom: "same database server, migrate later", while he's remote). Created 2026-11-28; 104 migrations applied; demo seed loaded. The separate platform Postgres (§4d) and the pgBackRest backups (§8 S3–S4) move to "before switch-over", not this week. The platform login still can't reach MagnetOS's data: the app, seed scripts and Prisma refuse any non-`platform_*` database (`src/lib/platform/db-guard.ts`).
- **The "magnet" analytics database lives on VPS 1 too**, and daily automations (not MagnetOS) write data into it that MagnetOS's analytics read. So VPS 1's Postgres can't be retired after switch-over, and the magnet database needs its own backups. The platform writes to it only in `OUTBOUND_MODE=live` (`magnetExecute` guard).
- **Vaultwarden has no backup** and lives only on VPS 2, which is at 97% disk. This is a risk to live client credentials today, independent of the platform: a nightly encrypted copy of its data to VPS 1 moves to the top of the list, right after freeing disk on VPS 2.
- **Railway is on Pro**, so static outbound IPs are available: Postgres on VPS 1 accepts connections only from those IPs (§6.1.4), no fallback needed.
- **VPS 2 disk (2026-11-28):** 373 of 387 GB used. Largest: `/home/rdpuser` 175 GB (clients 47, backups 36, .seo-utils 29, sonic 16, .claude 13), `/docker/staging` 90 GB (backups 71, sites 19), `/tmp` 75 GB (`/tmp/claude-1001` 65 GB of Claude Code temp files), Docker images 11.7 GB, build cache 1.4 GB. Cleanup and a weekly temp-file cleanup job go in the runbook.
- **Safe mode is built** (Task 2): `OUTBOUND_MODE` off/test/live at the send layer; `test` sends only to the allowlist and runs no schedulers or workers.

## 3. Constraints

- Two Hostinger VPSes: **VPS 1** `145.79.0.25` (Postgres for MagnetOS today; prod and dev share one database), **VPS 2** `31.220.63.80` / `srv1176248` (claude-sidecar, transcription, Vaultwarden, vault-bridge, seo-utils-bridge).
- App on Railway (Docker, single instance). Schedulers and in-memory rate limits assume one replica (`docs/architecture.md`).
- Uploads are written to the container's own disk (`process.cwd()/uploads`, ~11 call sites, e.g. `src/app/api/upload/route.ts`, `src/app/api/files/[filename]/route.ts`). On Railway this only survives redeploys if a volume is mounted; where MagnetOS keeps them today must be checked (§8 step S0).
- Production domain is `magnetos.io`. OAuth redirect URIs (Google, GHL, YouTube, Meta, LinkedIn, Pinterest, X, WordPress.com, Blogger, Tumblr) are registered against it.
- `AGENT_ENCRYPTION_KEY` encrypts stored connection tokens; the platform must use the same key as MagnetOS or the copied tokens become unreadable.
- Next.js is pinned at `16.1.3` in both repos. 2026 advisories fixed after it include a proxy/middleware bypass (CVE-2026-64642, fixed in 16.2.11), a Server Actions CSRF gap (CVE-2026-27978) and Server Actions denial-of-service fixes; the October 2026 release recommends **16.4.1+** with matching React.
- GitHub Actions `email-digests.yml` exists in both repos and calls `secrets.APP_URL`. Only one repo may have that secret set.

## 4. Approaches considered

### 4a. Where the database lives
| | Picked? | Trade-off |
|---|---|---|
| **Self-hosted Postgres on VPS 1, pgBackRest backups to VPS 2** | **Yes** (Jom: "maximize our own VPS" while in development) | ~$0 extra. Point-in-time restore without a managed service. Jom keeps the server patched; mitigated by keeping the setup small and alerting on failures. |
| Managed Postgres (Neon; Crunchy Bridge; Supabase) | Later (§9) | ~$90–225/month all in. Takes server care off Jom. Neon branches would replace dump-and-restore for staging copies. |
| Railway Postgres | No | Backups are scheduled snapshots, not continuous (to re-check if reconsidered). |

### 4b. Off-site copy
| | Picked? | Trade-off |
|---|---|---|
| **Second VPS only, for now** | **Yes** (Jom) | Covers a dead server or a bad delete. Doesn't cover losing the Hostinger account or a Hostinger-wide incident. |
| Second VPS + Cloudflare R2 (pgBackRest's second repository) | Later (§9) | ~$1–5/month; the 3-2-1 rule's "different company" copy. One config block when switched on. |

### 4c. How the team starts doing real work on the platform
| | Picked? | Trade-off |
|---|---|---|
| **Early switch-over for Magnet: platform takes over all of MagnetOS's work at end of week; MagnetOS stopped, kept as rollback** | **Yes** (Jom) | One system of record, no merge later. The platform is a full copy, so projects, clients, LSA, GBP and analytics already work for Magnet's clients on Magnet's logins. Cost: grey-label changes land on a live app, so staging must gate every change; backups move into this week. |
| Split by feature, both apps running | No | New clients would need entering twice; team uses two apps; two diverged databases to merge at the end. |
| Practice copy only | No | Jom wants real work on it this week. |

### 4d. Platform Postgres on VPS 1
| | Picked? | Trade-off |
|---|---|---|
| **A second, separate Postgres for the platform (Docker, own port and data directory, pgvector image)** | **Yes** (our call; see §8 S1 fit check) | Live MagnetOS untouched until the freeze; platform backups, restarts, superuser and settings are fully separate; "never connect to MagnetOS" is enforced by being a different server; moving it to another host later is clean. Cost: VPS 1 memory shared by two Postgres servers until MagnetOS's retires. |
| New databases inside MagnetOS's Postgres (runbook step 4 as first written) | Fallback | If VPS 1 lacks memory. Turning on WAL archiving needs a restart of that server; do it during the switch-over freeze, when MagnetOS is stopped anyway. |

### 4e. Sign-in
| | Picked? | Trade-off |
|---|---|---|
| **Invite-only email code for everyone, personal emails allowed; passwords removed** | **Yes** (Jom), lands week 2 | Nothing to leak or reuse. The inbox is the only factor (NIST 800-63B doesn't count email as a second factor). Mitigated by short sessions, new-device alerts, sign-out-everywhere (§7). |
| Email code + authenticator app for team accounts | Later (§9) | True two-factor for the accounts that see every agency. |

## 5. Hosting layout (this week)

```
                     magnetos.io (moves from MagnetOS service to platform-prod at switch-over)
                                   │
Railway ── platform-prod  (repo grey-platform, branch main,    own Redis, OUTBOUND_MODE=live after switch)
        ── platform-staging (repo grey-platform, branch staging, own Redis, OUTBOUND_MODE=off|test, Railway URL only)
        ── MagnetOS service (repo mm-tracker; stopped at switch-over, not deleted)

VPS 1 145.79.0.25
  ├─ Postgres "magnetos" (existing; MagnetOS DB; retired after the rollback window)
  └─ Postgres "platform" (new Docker, pgvector/pg17): platform_prod, platform_staging, platform_shadow
         │  pgBackRest: WAL streamed continuously + scheduled full/diff, encrypted
         ▼
VPS 2 31.220.63.80   pgBackRest repository (dedicated user, own directory)
  └─ also: sidecar, transcription, Vaultwarden (Vaultwarden data backed up nightly to VPS 1)
```

- Staging gets its own Railway URL; no custom domain. `platform-staging` keeps `OUTBOUND_MODE=off` (or `test` with an allowlist of team addresses).
- Production keeps the `magnetos.io` domain at switch-over (our call): every OAuth redirect URI, webhook URL, client email link and bookmark keeps working, which is what makes a one-week switch possible. The neutral platform domain (grey-label Q1) is added later for agency-facing pages, before the first non-Magnet agency signs in; nothing agency-facing exists until then.
- Postgres version for the new server: match MagnetOS's major version (from §8 S1) so the dump restores cleanly; pg17 if MagnetOS is on 17.

## 6. Security baseline

Target standard: **OWASP ASVS 5.0 Level 2** for the app (the usual bar for B2B SaaS handling client data), **CIS benchmarks** for the Linux servers, Docker and Postgres. US only, so no GDPR/HIPAA scope.

### 6.1 Week 1 (before switch-over)
1. **Patch Next.js to 16.4.1+ and React to the matching release.** Done in `mm-tracker` first (live MagnetOS is exposed today), then merged here with `git merge upstream/staging`.
2. **Secrets per environment.** Staging gets a new `AUTH_SECRET`, `CRON_SECRET` and any other session/signing secret; production keeps MagnetOS's so team sessions survive the switch. `AGENT_ENCRYPTION_KEY` stays the same everywhere the copied data must be read. The `info@team.marketing` password posted in Discord gets rotated.
3. **Database users.** On the platform Postgres: a `platform_owner` role that owns the schema and runs migrations, and a `platform_app` role the app connects as (not superuser, not owner; this is also what row-level security needs later). Separate passwords per environment. The platform server has no MagnetOS database on it, so the app physically cannot reach MagnetOS's data.
4. **Postgres network.** TLS required (`sslmode=require` in every URL). Port open only to Railway's outbound addresses if the Railway plan has static egress IPs; otherwise a strong password + TLS + `pg_hba` limited to the platform databases and roles, and the port is moved off 5432. Superuser login only over the local socket.
5. **Server hardening (both VPSes).** SSH keys only, no root login, `ufw` firewall allowing only needed ports, `unattended-upgrades` for security patches, `fail2ban` on SSH.
6. **Backups encrypted.** pgBackRest repository encryption on; the key lives in Jom's password manager, not on either server.
7. **Safe mode** (grey-label Task 2) on staging so the copied data never sends anything.
8. **Database guard** (grey-label Task 1): the app refuses to start unless `DATABASE_URL` names a `platform_*` database.
9. **Staging and local dev are cut off from live third parties** (our call). Safe mode blocks sends, but token refreshes and reads still run, and several providers (GHL, X, LinkedIn and others) rotate refresh tokens: a refresh from staging would silently break production's connection. So right after every restore into `platform_staging`, a script clears stored OAuth tokens and connection secrets (agency connections, social/YouTube/Meta/GHL connections and similar rows); staging and local `.env` leave out env refresh tokens unless a test needs one, and `MAGNET_DATABASE_URL_WRITE` is never set outside production (`MAGNET_DATABASE_URL` stays read-only). Testing a real integration on staging means connecting a test account there.

### 6.2 Weeks 2+ (before the first non-Magnet agency signs in)
1. Invite-only email-code sign-in (§7).
2. Tenant isolation exactly as the grey-label spec (§6.4 there: `tenantDb`, lint ban, cross-agency tests). **Moved forward from its Phase 4:** Postgres row-level security on the most sensitive tables (`ClientAccount`, `ProjectOverview` credential rows) before the pilot agency, running as `platform_app`.
3. Audit log: sign-ins, and every view or change of a client's details or credentials (who, when, what, from where).
4. Security headers: Content-Security-Policy, HSTS, `frame-ancestors 'none'`, Referrer-Policy, X-Content-Type-Options.
5. SSRF guard: any server-side fetch of a user- or client-supplied URL (SEO, blog, photo tools) refuses private, loopback and link-local addresses.
6. Uploads: type and size allowlist; served with `Content-Disposition` and `X-Content-Type-Options: nosniff`.
7. Logs never contain passwords, codes, tokens or credential rows.
8. CI on every pull request: `tsc`, lint, tests, build, `npm audit`, CodeQL; Dependabot for dependency updates; GitHub secret scanning with push protection.
9. Sidecar: requests require its bearer token; its tool permissions limited so text from client websites can't direct it.
10. Before the pilot agency: an OWASP ZAP baseline scan of staging, and a one-page incident plan (who to notify, which keys to rotate, how to cut access).

## 7. Sign-in (week 2)

- One sign-in page. Enter email → if it belongs to an **invited, active** user (team, agency staff, or an existing CLIENT user), a 6-digit code is emailed; anyone else sees the same "if this email is registered, we've sent a code" message.
- Builds on the existing `client-code` provider (`src/lib/auth.ts`, `src/actions/client-auth.ts`: TTL, 5 attempts already there). Extended to all roles; the password provider is removed once every team user has signed in by code once.
- Codes: 6 digits, 10 minutes, single use, stored hashed, 5 attempts, rate-limited per email and per IP, resend cooldown.
- Invites: platform team invites team users and agency owners; agency owners invite their staff. No self sign-up.
- Sessions: team 12 hours, agency 7 days, CLIENT unchanged. Every request re-checks `isActive` (and agency membership for agency users); a `sessionVersion` on `User` powers "sign out everywhere".
- Email alert on sign-in from a new device. Sign-ins written to the audit log.
- **Break-glass:** if email sending fails nobody can sign in. A server-only script (run from Railway's shell) issues a single-use, 15-minute admin sign-in link; every use is logged. Documented in the incident plan.
- Code emails: team and HOUSE users from Magnet's sender; agency users from the grey sender (grey-label Task 7). Until Task 7 lands, only team users sign in, so Magnet's sender is fine.

## 8. Week plan and switch-over

Each step is run by Jom, one command at a time, with Claude checking each result. Claude never connects to the MagnetOS database; read-only checks against it (dump, counts) are run by Jom.

- **S0. Checks.** VPS 1 and VPS 2: CPU, memory, disk, Postgres version, Docker containers. Railway: whether the MagnetOS service has a volume, its size, and where `uploads/` lives; whether the plan has static outbound IPs. DNS: who hosts `magnetos.io` and its TTL.
- **S1. Patch.** Next.js/React upgrade in `mm-tracker` (§6.1.1), deployed to MagnetOS after its own checks, merged into `grey-platform`. Not on the critical path (our call): if it slips, switch over on 16.1.3 and patch the platform first thing after.
- **S2. Backup MagnetOS** (runbook 4a): `pg_dump -Fc` on VPS 1, copied to VPS 2 too.
- **S3. Platform Postgres** on VPS 1 (Docker, pgvector image, persistent volume, TLS, roles from §6.1.3). If S0 shows too little memory, use the fallback in §4d.
- **S4. pgBackRest** on the platform Postgres → repository on VPS 2 (encrypted; weekly full, daily differential, continuous WAL; keep 2 full backups + WAL for 14 days). Alert email when archiving fails or the last backup is older than 26 hours. **Restore test:** restore to a chosen time into a scratch database and compare row counts.
- **S5. Staging.** Restore the S2 dump into `platform_staging`; create `platform_shadow`. Local `.env` (runbook step 5) and `platform-staging` on Railway with new secrets, `OUTBOUND_MODE=off`, own Redis, no `REDIS_URL` shared with MagnetOS. Grey-label Tasks 1–2 land here.
- **S6. Rehearsal on staging.** Run the switch-over steps below against staging end to end, time them, fix the runbook.
- **S7. Switch-over** (evening, announced to the team):
  1. Freeze: team stops working in MagnetOS. Stop MagnetOS's schedulers and workers (scale the service to zero or set it to a no-op start), let its Redis queues drain first.
  2. `pg_dump` MagnetOS prod → restore into `platform_prod` → `prisma migrate deploy` → row counts match.
  3. Copy MagnetOS's uploaded files to the platform-prod volume (from S0).
  4. `platform-prod` on Railway: MagnetOS's variables, with `DATABASE_URL` → `platform_prod` (as `platform_app`), its own Redis, `OUTBOUND_MODE=live`. Deploy from `main`.
  5. Move `magnetos.io` from the MagnetOS service to `platform-prod` (TTL lowered the day before). Webhooks and OAuth callbacks on that domain follow automatically; any that point at a Railway URL directly (S0 list) are repointed.
  6. Make sure only one repo's `email-digests.yml` has `APP_URL`/`CRON_SECRET` set.
  7. Smoke test with the team: sign in, boards, tasks, a client, LSA, GBP, analytics pages, one test email to a team address, one scheduled job run.
  8. First pgBackRest full backup of `platform_prod` taken and verified.
- **S8. Rollback window: 48 hours.** Rollback = stop platform-prod, move the domain back, restart MagnetOS. Anything done on the platform since the switch is lost to MagnetOS (re-entered by hand); that is why the window is short. After 48 hours, rollback is off the table, but MagnetOS's database and service stay stopped, not deleted, for 2 weeks.

**Code at switch-over and after** (our call): production at the switch is `mm-tracker`'s `staging` as of the freeze (including any Phase 0 changes), plus the Next.js patch, plus grey-label Tasks 1–2, and nothing else, so `prisma migrate deploy` in S7.2 applies few or no migrations. Tasks 3+ wait until after the rollback window. At the switch `mm-tracker` freezes: from then on every fix is made in `grey-platform`, and `upstream` merges stop.

**Release rule after switch-over:** every change goes `feature branch → staging (checked) → main`. Migrations run with `prisma migrate deploy` as a Railway pre-deploy step. A risky change gets a restore point noted before deploy.

## 9. Ready phase (written now, switched on by trigger)

| Upgrade | Trigger | What it is |
|---|---|---|
| Off-site copy on Cloudflare R2 | Before the first non-Magnet agency's data is on the platform, or any Hostinger account issue | pgBackRest second repository; Vaultwarden backup there too. ~$1–5/month. |
| Authenticator-app 2FA for team | Before 10 agencies, or any account-takeover scare | TOTP on team accounts, email code stays for agencies. |
| Files to object storage | Before running a second app copy | One storage helper replacing the ~11 `uploads/` call sites; backfill script. |
| Web / worker split | App CPU or memory consistently > 70%, or before a second web copy | Same image, two Railway services; `PROCESS_ROLE=web|worker`; cron and BullMQ only in worker; rate limits and broadcasters moved to Redis. |
| Connection pooler | More than one app copy | PgBouncer (transaction mode) on VPS 1. |
| Managed database | ~30 agencies, VPS 1 consistently busy, Postgres care > 2 hours/week, or the first data incident | Neon or Crunchy Bridge; move by dump/restore during a short freeze; `extensions` schema + pgvector checked on the target first. |
| Monitoring upgrade | 10 agencies | Error tracking (Sentry) and an external uptime check, if not already added. |

Each row gets its own short runbook in `docs/superpowers/runbooks/` when it's switched on.

## 10. White label

1. **Whose accounts:** unchanged from the grey-label spec. Before switch-over only Magnet (HOUSE) and Phase 0 agencies exist in the data; Magnet's env logins serve HOUSE clients as today.
2. **Sender:** code emails per §7; otherwise unchanged (grey-label Task 7).
3. **Reaches the client:** staging runs `OUTBOUND_MODE=off`; production is `live` only after MagnetOS is stopped, so no client hears from both. Existing white-label guards stay.
4. **Roles and isolation:** no agency user signs in until grey-label Tasks 4–5 and §6.2 items 1–2 are on production. The `magnetos.io` domain is team- and HOUSE-facing only; agency-facing pages use the neutral domain.
5. **Per-agency features:** none added by this design.
6. **Data and analytics:** unchanged; the magnet analytics DB is shared with nothing new.
7. **Agents and intake:** unchanged.
8. **Tests:** database-guard test, safe-mode refusal tests (grey-label Tasks 1–2), a test that the staging and production `AUTH_SECRET` differ (env check script), sign-in tests for invited vs uninvited emails and for each role.

## 11. Verification

- S4 restore test passed and its time recorded (that time is our real recovery time).
- S6 rehearsal completed on staging with the timings written into the runbook.
- S7 smoke test checklist signed off by the team.
- After switch-over: a quarterly restore test, written down each time.

## 12. Left to the builder

- Exact pgBackRest settings beyond §8 S4 (process count, compression), Docker compose for the new Postgres, and the alert mechanism (a cron script that emails, using the existing Gmail sender).
- Whether the platform Postgres listens on a new port or the existing one is moved.
- The env check script's exact form.
