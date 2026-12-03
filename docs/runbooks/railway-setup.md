# Railway + reporting.ceo setup (production)

Railway deploys **`main` only**, to the `platform_prod` database on VPS 1, with `OUTBOUND_MODE=off` until switch-over (Jom, 2026-12-02). Nothing reaches clients in off mode.

Do the steps in order. Database details are in `docs/runbooks/db-roles-and-network.md` (prod block); Google steps are in `docs/runbooks/google-cloud-setup.md`.

## 1. Project

1. https://railway.com → **New Project** → **Empty project**. Name it `reporting-ceo`.
   - Keep it separate from MagnetOS's project.
   - If you already have a grey-platform project with a `platform-staging` service, use that project instead, and remove or stop `platform-staging` once prod works (there's no staging deploy).
2. The plan must be **Pro**: static outbound IPs (step 3) are a Pro feature, and the VPS firewall needs them.

## 2. Services

1. **Redis:** **+ Create → Database → Redis**. Keep Railway's defaults; don't change its start command, which ends Railway support for the database. Its default `noeviction` and disk snapshots are enough: a missed job is planned again on the next run.
2. **App:** **+ Create → GitHub Repo → `jom657/grey-platform`**. Approve Railway's GitHub access if asked. Then:
   - **Settings → Service name:** `platform-prod`.
   - **Settings → Source → Branch:** `main`. Leave auto-deploy on.
   - **Settings → Build:** Dockerfile. Railway detects the repo's `Dockerfile`; nothing to change.
   - **Pre-deploy command and health check:** nothing to set. The repo's `railway.json` already runs migrations (`npx tsx prisma/deploy-migrate.ts`) and checks `/api/health`. The check passes only when the database and Redis are reachable.

## 3. Static outbound IPs (so the VPS lets Railway in)

1. `platform-prod` → **Settings → Networking → Static Outbound IPs → Enable**.
2. Copy the IP(s) it shows.
3. On VPS 1 as superuser, follow the prod block of `db-roles-and-network.md`:
   - `bootstrap-roles.sql` with `env=prod`;
   - the `platform_prod_*` logins;
   - the `vector` and `pg_trgm` extensions in `extensions`;
   - `pg_hba.conf` lines for these IPs;
   - `ufw allow from <IP> to any port 5432`.

   Keep MagnetOS's lines untouched. Reload Postgres; don't restart it.

## 4. Variables (`platform-prod` → Variables → Raw editor)

Paste and fill these in. Keep every secret in Vaultwarden.

```
# Safe mode: nothing is sent until switch-over
OUTBOUND_MODE=off

# Identity
PLATFORM_NAME=Reporting CEO
NEXT_PUBLIC_APP_URL=https://app.reporting.ceo
AUTH_SECRET=<generate: openssl rand -base64 48>
AUTH_TRUST_HOST=true
# Encrypts every saved login (Google, Ads, agency connections). Losing it breaks them all: keep it in Vaultwarden.
AGENT_ENCRYPTION_KEYS=k1:<generate: openssl rand -hex 32>

# Database (platform_prod on VPS 1; see db-roles-and-network.md)
DATABASE_URL=postgresql://platform_prod_web:<pw>@<DB_HOST>:5432/platform_prod
MIGRATE_DATABASE_URL=postgresql://platform_prod_migrate:<pw>@<DB_HOST>:5432/platform_prod?sslmode=require&sslcert=/app/certs/platform-db-ca.crt&sslaccept=strict
PGSSLROOTCERT=/app/certs/platform-db-ca.crt
DB_POOL_MAX=10

# Analytics store logins (printed by bootstrap-roles.sql env=prod)
ANALYTICS_WRITER_URL=postgresql://analytics_prod_writer:<pw>@<DB_HOST>:5432/platform_prod
ANALYTICS_READER_URL=postgresql://analytics_prod_reader:<pw>@<DB_HOST>:5432/platform_prod
ANALYTICS_TENANT_URL=postgresql://analytics_prod_tenant:<pw>@<DB_HOST>:5432/platform_prod
# ANALYTICS_FETCH  ← leave unset until the smoke fetch passes (step 8)

# Redis
REDIS_URL=${{Redis.REDIS_URL}}

# Google (google-cloud-setup.md)
PLATFORM_GOOGLE_CLIENT_ID=<from Google Cloud>
PLATFORM_GOOGLE_CLIENT_SECRET=<from Google Cloud>
# PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN  ← not needed: Ads API access is on the Cloud project (google-cloud-setup.md step 8)

# Alerts (only send in live)
DISCORD_WEBHOOK_PLATFORM_HEALTH=<Discord webhook URL>
```

- Never set `MAGNET_DATABASE_URL` or any MagnetOS value.
- The full list, with what is optional, is in `docs/environment-variables.md`.

## 5. reporting.ceo (Namecheap)

Use **`app.reporting.ceo`** for the app. Namecheap can't point the bare domain (`reporting.ceo`) at Railway with a CNAME, so send the bare domain to the app with a redirect.

1. Railway → `platform-prod` → **Settings → Networking → Custom Domain** → enter `app.reporting.ceo`. Railway shows a **CNAME target** (like `xxxx.up.railway.app`), and sometimes a TXT record to verify.
2. Namecheap → **Domain List → reporting.ceo → Manage → Advanced DNS → Host records**:

   | Type | Host | Value | TTL |
   |---|---|---|---|
   | CNAME | `app` | the Railway target from step 1 | Automatic |
   | TXT | (as Railway shows, e.g. `_railway-verify.app`) | the value Railway shows | Automatic |
   | URL Redirect (301) | `@` | `https://app.reporting.ceo` | — |
   | URL Redirect (301) | `www` | `https://app.reporting.ceo` | — |

   Delete Namecheap's default parking records for `@` and `www` first.
3. Google verification (google-cloud-setup.md step 3): add the **TXT** record Search Console gives you, Host `@`.
4. Wait for Railway to show the domain as active with a certificate (minutes, up to a few hours). Then `https://app.reporting.ceo` serves the app.
5. Make sure `NEXT_PUBLIC_APP_URL` is exactly `https://app.reporting.ceo`, and that the Google OAuth redirect is `https://app.reporting.ceo/api/integrations/google/oauth/callback`.

**Privacy and terms pages:** they already exist, named after `PLATFORM_NAME`: `https://app.reporting.ceo/privacy` and `https://app.reporting.ceo/terms`. Use these two URLs on Google's consent screen.

## 6. First deploy

1. Merge the PR `staging` → `main`. Railway builds; the pre-deploy step runs migrations; then the app starts.
2. Watch **Deployments → logs**. Common first-deploy failures:
   - database unreachable: IPs or `pg_hba`/`ufw` (step 3);
   - certificate errors: `PGSSLROOTCERT` / `MIGRATE_DATABASE_URL` parameters;
   - "not a platform database": a URL that doesn't point at `platform_prod`.
3. When healthy, open `https://app.reporting.ceo`. You should see the sign-in page with "Reporting CEO".

## 7. First admin

Railway → `platform-prod` → **⋮ → Shell** (or `railway ssh`):

```
npm run admin:create -- --email you@example.com --name "Your Name"
```

It prints a generated password once; store it in Vaultwarden. Sign in.

## 8. Turn on analytics

1. **Agencies** → "Platform Google account" → **Connect** with `info@team.marketing`.
2. Create Agency SEO, plus Magnet as a regular agency. Add 1–2 test clients and their Search Console, GA4, GBP and Ads ids (or connect logins).
3. In the Railway shell, run `npm run analytics:smoke`. Every source must report a good shape.
4. Set `ANALYTICS_FETCH=on` in Variables. Railway redeploys, then the nightly plan and backfill start loading history.
5. Check **Platform health** the next morning.

## Checklist

- [ ] Railway project + Pro plan
- [ ] Redis + `platform-prod` service on `main`
- [ ] Static outbound IPs → VPS `pg_hba` + `ufw`; prod roles and extensions
- [ ] Variables pasted (`OUTBOUND_MODE=off`, no `ANALYTICS_FETCH`)
- [ ] `app.reporting.ceo` CNAME + redirects in Namecheap; Railway certificate active
- [ ] PR merged, deploy healthy
- [ ] `admin:create`, grey account connected
- [ ] Smoke fetch passes, then `ANALYTICS_FETCH=on`
