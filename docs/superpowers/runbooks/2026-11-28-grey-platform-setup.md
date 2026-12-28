# Grey-platform setup: step by step

> **Superseded on deploys (Jom, 2026-12-02):** there is no Railway staging deploy. Railway deploys `main` only, to `platform_prod` (`OUTBOUND_MODE=off` until switch-over). Step 6 below is void; follow **Step 9** for the first prod deploy. Branch flow: feature → `staging` (local merge) → push `origin/staging` (CI) → PR `staging` → `main` → merge when CI is green.
>
> **Superseded on data (Jom, 2026-12-01):** don't copy or restore MagnetOS's database (or the magnet analytics DB) into any `platform_*` database. Create `platform_staging` empty and seed it with test data; Magnet Marketing is onboarded fresh. Any step below that dumps or restores MagnetOS data is void. See CLAUDE.md.

Sets up the new `grey-platform` project next to `mm-tracker` so live MagnetOS is never touched. Spec: `docs/superpowers/specs/2026-11-28-grey-label-platform-design.md`. Plan: `docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md`.

Run the PowerShell commands one at a time. Anything in `<angle brackets>` is a value you fill in.

---

## Step 1. Commit the plan in mm-tracker

So the copy includes the spec and the plan.

```powershell
cd "D:\Magnet Marketing\magnetos\mm-tracker"
```
```powershell
git add docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md
```
```powershell
git commit -m "docs: grey-label phase 0-1 plan and setup steps"
```

Check: `git log --oneline -3` shows the plan commit and `docs: grey-label platform design spec`.

---

## Step 2. Create the empty GitHub repo

1. github.com → **New repository**.
2. Owner `jom657`, name `grey-platform`, **Private**.
3. Leave **everything unticked**: no README, no .gitignore, no license.
4. Create. Keep the page open; you need its URL: `https://github.com/jom657/grey-platform.git`.

---

## Step 3. Create the local folder (a full copy with history)

Copy from your local `mm-tracker` (not GitHub), so it includes commits you haven't pushed.

```powershell
git clone "D:\Magnet Marketing\magnetos\mm-tracker" "D:\Magnet Marketing\magnetos\grey-platform"
```
```powershell
cd "D:\Magnet Marketing\magnetos\grey-platform"
```

Point the remotes the right way: MagnetOS on GitHub becomes `upstream`, the new repo becomes `origin`.

```powershell
git remote remove origin
```
```powershell
git remote add upstream https://github.com/jom657/mm-tracker.git
```
```powershell
git remote add origin https://github.com/jom657/grey-platform.git
```
```powershell
git fetch upstream
```

Make sure both branches exist locally (the clone only checks out `staging`):

```powershell
git branch main upstream/main
```

Push both branches to the new repo:

```powershell
git push -u origin staging
```
```powershell
git push -u origin main
```

Check:
```powershell
git remote -v
```
Expected: `origin` → `jom657/grey-platform.git`, `upstream` → `jom657/mm-tracker.git`. On GitHub, the new repo shows the `staging` and `main` branches with full history.

> Uncommitted work in `mm-tracker` (the social OAuth changes) is **not** copied. That's intended; it arrives later through `upstream` once it's committed there.

---

## Step 4. Back up MagnetOS and create the new databases (on the VPS)

SSH to the VPS (`145.79.0.25`). Find the MagnetOS database name from `mm-tracker\.env` → `DATABASE_URL` (the part after the last `/`, before any `?`). Below it's `<MAGNETOS_DB>`.

**4a. Backup MagnetOS production** (custom format, compressed):
```bash
pg_dump -U <db_user> -h localhost -Fc -f ~/backups/magnetos-$(date +%F).dump <MAGNETOS_DB>
```
Check the file is there and not tiny: `ls -lh ~/backups/`.

**4b. Create the platform databases:**
```bash
createdb -U <db_user> -h localhost platform_staging
createdb -U <db_user> -h localhost platform_shadow
```

**4c. pgvector in the `extensions` schema on both** (same layout as MagnetOS):
```bash
psql -U <db_user> -h localhost -d platform_shadow -c "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector SCHEMA extensions;"
```
(For `platform_staging`, the restore in 4d brings the schema and extension with it.)

**4d. Restore the MagnetOS copy into staging:**
```bash
pg_restore -U <db_user> -h localhost --no-owner --no-privileges -d platform_staging ~/backups/magnetos-<date>.dump
```
A warning that the `extensions` schema or `vector` extension already exists is fine. Any other error: stop and send me the output.

**4e. Check the copy:**
```bash
psql -U <db_user> -h localhost -d platform_staging -c 'SELECT count(*) FROM "Project";'
psql -U <db_user> -h localhost -d <MAGNETOS_DB>   -c 'SELECT count(*) FROM "Project";'
```
Both counts should match.

> `platform_staging` now holds real client data, including credential rows. Same access rules as production; don't share dumps.

---

## Step 5. The new folder's `.env` (most important step)

Until this is done, **don't run** `npm run dev`, `npx prisma ...` or `npm test` in `grey-platform`.

1. Copy the env file:
```powershell
Copy-Item "D:\Magnet Marketing\magnetos\mm-tracker\.env" "D:\Magnet Marketing\magnetos\grey-platform\.env"
```
2. Open `grey-platform\.env` and change:
   - `DATABASE_URL` → same server, database **`platform_staging`**
   - the shadow database URL (`SHADOW_DATABASE_URL` or whatever name `prisma.config.ts` uses) → **`platform_shadow`**
   - add `OUTBOUND_MODE=off`
   - make sure `ENABLE_SCHEDULER_IN_DEV` is **not** `true` (delete the line if present)
3. Double-check: search the file for `<MAGNETOS_DB>`. It must not appear anywhere.

Then:
```powershell
cd "D:\Magnet Marketing\magnetos\grey-platform"
```
```powershell
npm install
```
```powershell
npx prisma generate
```
```powershell
npx prisma migrate status
```
Expected: "Database schema is up to date" for `platform_staging`. If it names any other database, stop and fix `.env`.

---

## Step 6. Railway (void: no staging deploy, see Step 9)

Kept for history only; don't create a `platform-staging` service.

1. Railway → New service → GitHub repo `jom657/grey-platform`, branch `staging`. Name it `platform-staging`.
2. Add a Redis plugin to that service.
3. Variables: copy MagnetOS's, then change `DATABASE_URL` → `platform_staging`, add `OUTBOUND_MODE=off`.
4. **Don't change any webhook URL anywhere** (WhatsApp/Whapi, CallRail, Stripe, Google OAuth, GHL, n8n). They keep pointing at MagnetOS until switch-over.
5. Don't add a custom domain yet; use the Railway URL.

---

## Step 7. Open a new Claude session in the new folder

1. Claude desktop app → Code → new session → choose folder `D:\Magnet Marketing\magnetos\grey-platform`.
2. First message:

> Read `docs/superpowers/specs/2026-11-28-grey-label-platform-design.md` and `docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md`. This repo is the grey-label platform, a copy of MagnetOS (`upstream` = mm-tracker). Steps 1–5 of `docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md` are done: `.env` points at `platform_staging`, `OUTBOUND_MODE=off`. Start Phase 1, Task 1, using subagent-driven development. Never connect to the MagnetOS database and never push to origin main/staging without asking.

3. Optional but recommended: update `CLAUDE.md` in `grey-platform` in that session (project name, "never the MagnetOS DB", `OUTBOUND_MODE`), so every later session knows.

---

## Step 8. Phase 0 in parallel (in mm-tracker / live MagnetOS)

For the agencies waiting this week. Follow Task 0 of the plan: create each agency, connect `info@team.marketing` for Google, build one GHL form per agency, dry run with a test agency. Do this from the `mm-tracker` session, not the new one.

---

## Step 9. First prod deploy (empty `platform_prod`)

Do this before the first merge to `main` reaches Railway. Order matters; operations design §3a has the same list.

**9a. Database (Jom, as superuser on VPS 1).** Follow `docs/runbooks/db-roles-and-network.md` §1e "Prod": the `platform_prod_*` roles, `CREATE DATABASE platform_prod OWNER platform_prod_migrate`, `vector` **and `pg_trgm`** in the `extensions` schema, the grants, then **`analytics-db/bootstrap-roles.sql` with `-v env=prod`** (once; creates the `analytics_prod_*` logins), then `REVOKE CONNECT ... FROM PUBLIC`, `pg_hba.conf` and `ufw` lines for Railway's prod egress IPs.

**9b. Railway service `platform-prod`** (repo `jom657/grey-platform`, branch **`main`**, "Wait for CI" on), with its own Redis (`noeviction`, AOF). Variables:
- `DATABASE_URL` = `platform_prod_web`; **`MIGRATE_DATABASE_URL` = `platform_prod_migrate` (required:** the pre-deploy step runs `prisma migrate deploy` and the analytics runner, which need the role that owns the database; with only the web role they fail).
- `ANALYTICS_WRITER_URL`, `ANALYTICS_READER_URL`, `ANALYTICS_TENANT_URL` = the `analytics_prod_*` logins from 9a. `ANALYTICS_MAINT_URL` (migrate login) only before switch-over: maintenance runs in live only.
- `PGSSLROOTCERT`, `DB_POOL_MAX=10`, `REDIS_URL`, fresh `AGENT_ENCRYPTION_KEYS` / `AUTH_SECRET` / `CRON_SECRET` (escrowed in Vaultwarden), `PLATFORM_*`.
- `OUTBOUND_MODE=off`. **`ANALYTICS_FETCH` unset** for now (9e).
- Don't change any webhook URL anywhere (WhatsApp/Whapi, CallRail, Stripe, Google OAuth, GHL, n8n). They keep pointing at MagnetOS until switch-over.

**9c. Deploy.** Merge the release into `main` (after CI is green). The pre-deploy step migrates the empty database; `/api/health` must return 200 (`{"ok":true,"db":"ok","redis":"ok"}`).

**9d. First admin.** An empty database has no users, registration needs an invitation and invitations are emailed (refused in `off`). Create the first admin in the container:

```bash
railway ssh            # into platform-prod (working directory /app)
npm run admin:create -- --email <your address> --name "<your name>"
```

It refuses any database not named `platform_*`, creates no demo data, and upserts the user as an active ADMIN (bcrypt, cost 12, the same as sign-in). With no `ADMIN_PASSWORD` set it generates a 32-character password and prints it **once**: store it in Vaultwarden immediately. To choose the password instead, set `ADMIN_PASSWORD` for that one command (12+ characters; never pass it as an argument). Running it again for the same email resets that user's password. **Never run `npm run db:seed` on prod** (it creates `password123` admins and demo clients; the seed isn't even in the image).

**Onboarding catalog.** Seed it once (it has no npm script and isn't in the image, so run it from a checkout with `DATABASE_URL` set to the `platform_prod_migrate` URL): `npx tsx prisma/seed-onboarding-catalog.ts`. The client start form (`/start/<token>`) works without it, from the built-in questions; the service pickers and the onboarding builder stay empty until it is seeded.

**9e. Logins, smoke fetch, then analytics fetching.**
1. Sign in, create Magnet's agency data, connect Magnet's Google / Ads / Meta on its agency page (not HighLevel: switch-over only) and its clients' data sources.
2. In the container: `npm run analytics:smoke` (optionally `-- --client <ClientAccount id>`). For one client per kind (GSC, GA4, Ads, LSA, GBP) it runs the real fetcher for one recent day and **loads nothing**; it prints the shape check, row counts and totals per source. Exit 0 = every fetched check passed; 1 = an API answered in an unexpected shape (do **not** turn fetching on); 2 = a check couldn't fetch, or nothing was connected. Compare the printed totals with each source's own UI for that day.
3. Only then set `ANALYTICS_FETCH=on` on `platform-prod` and redeploy: the nightly plan and the off-hours backfill start.

---

## Later: pulling MagnetOS fixes into grey-platform

```powershell
cd "D:\Magnet Marketing\magnetos\grey-platform"
```
```powershell
git fetch upstream; git merge upstream/staging
```

## Checklist

- [ ] 1. Plan committed in mm-tracker
- [ ] 2. Empty private GitHub repo `jom657/grey-platform`
- [ ] 3. Local folder cloned, remotes `origin` + `upstream`, branches pushed
- [ ] 4. MagnetOS backup taken; `platform_staging` (restored copy) and `platform_shadow` created; counts match
- [ ] 5. `grey-platform\.env` points only at `platform_*`; `OUTBOUND_MODE=off`; `prisma migrate status` OK
- [ ] 6. (void: no staging deploy)
- [ ] 7. New Claude session started in `grey-platform`
- [ ] 8. Phase 0 running in MagnetOS
- [ ] 9. First prod deploy: database + `bootstrap-roles.sql env=prod` (9a), `platform-prod` variables incl. `MIGRATE_DATABASE_URL`, `ANALYTICS_FETCH` unset (9b), deploy healthy (9c), `npm run admin:create` (9d), logins + `npm run analytics:smoke` exit 0, then `ANALYTICS_FETCH=on` (9e)
