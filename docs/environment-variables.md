# Environment variables

Every env var MagnetOS reads, with what happens when it's unset. Moved out of CLAUDE.md.

```env
AUTH_SECRET="your-secret-key"  # also signs agent run tokens for /api/agent-mcp (unset: every agent request is refused) and the one-time upload links of /api/team-mcp (unset: "File uploads aren't set up on this server.")
DATABASE_URL="postgresql://..."
NEXTAUTH_URL="http://localhost:3000"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Grey-label platform. DATABASE_URL and SHADOW_DATABASE_URL must name a
# platform_* database (platform_dev, platform_staging, platform_shadow,
# platform_prod): the app, the seed scripts and prisma.config.ts refuse to
# start otherwise (src/lib/platform/db-guard.ts).
# Safe mode: off | test | live. Unset or unknown = off (no schedulers/workers,
# every outbound send refused). test = manual sends only to the allowlist,
# still no schedulers/workers. live = everything (switch-over only). Writes to
# the live magnet analytics DB (magnetExecute) are allowed only in live.
OUTBOUND_MODE=off
OUTBOUND_TEST_ALLOWLIST=""        # comma-separated emails / ids allowed in test
# Modules hidden for now (menu links and a 404 from src/proxy.ts) are switched back on by key:
# billing, agents, photos, video, vault, seo-utils, departments, crm, api-keys, templates, websites.
# Unset/empty = all hidden. Registry: src/lib/platform/modules.ts.
PLATFORM_ENABLED_MODULES=""
PLATFORM_NAME=""                  # neutral platform name shown to agencies
PLATFORM_URL=""
PLATFORM_LOGO_LIGHT_URL=""        # optional: replaces the built-in logo (public/platform-logo-on-*.svg) on platform pages
PLATFORM_LOGO_DARK_URL=""
PLATFORM_SUPPORT_EMAIL=""
PLATFORM_DEMO_URL=""              # landing page "Book a demo" link (booking page). Unset = mailto PLATFORM_SUPPORT_EMAIL; neither = "Sign in" becomes the main button
PLATFORM_GOOGLE_CLIENT_ID=""      # grey account (info@team.marketing) OAuth client
PLATFORM_GOOGLE_CLIENT_SECRET=""
PLATFORM_GBP_CLIENT_ID=""         # optional: OAuth client in the Cloud project with Business Profile API access. Set = every GBP sign-in (agency, client link, platform GBP account card) and refresh uses it; GBP grants on the other client show "reconnect needed". Redirect URIs: /api/integrations/google/oauth/callback and /api/integrations/platform-google/callback
PLATFORM_GBP_CLIENT_SECRET=""
PLATFORM_GOOGLE_EMAIL=""          # optional: the only address the grey account connect accepts (e.g. info@team.marketing)
PLATFORM_DRIVE_ROOT_ID=""         # optional grey account Drive root for client folders. Unset or not visible (drive.file: a hand-made folder) = the platform makes "<PLATFORM_NAME> Clients" itself and stores it in SystemSettings
PLATFORM_ACCESS_EMAIL=""          # shown to agency clients in "grant access" steps (never the house address); unset = "ask your account manager"
HOUSE_SENDER_NAME="Magnet Marketing"

# Database connection (src/lib/platform/db-pool.ts; roles, TLS and the
# connection budget: docs/runbooks/db-roles-and-network.md).
DB_POOL_MAX="10"                  # app pool size; default 10 (prod 10, dev 4 per the budget)
PGSSLROOTCERT=""                  # path to the private CA cert. Set = TLS required and verified
                                  # (verify-full: CA + host name); unset = no TLS override (local dev / tunnel)
MIGRATE_DATABASE_URL=""           # REQUIRED on Railway (prod): platform_<env>_migrate login used by
                                  # prisma/deploy-migrate.ts (pre-deploy). The migrate role owns the database;
                                  # with only DATABASE_URL (the web role) `prisma migrate deploy` and the
                                  # analytics runner's CREATE SCHEMA fail. Unset = DATABASE_URL (local dev only).

# Encryption of stored OAuth tokens, credentials and API keys
# (src/lib/agents/security/crypto.ts, AES-256-GCM). Escrow every key in
# Vaultwarden: without it, a restored database can't be decrypted.
# AGENT_ENCRYPTION_KEYS: comma-separated "k<n>:<64 hex chars>" (openssl rand -hex 32),
# NEWEST LAST; new writes use the last key, reads pick the key by the ciphertext's
# "k<n>:" prefix, and legacy unprefixed ciphertexts are read with k1.
# Unset: AGENT_ENCRYPTION_KEY alone is used as k1 (existing environments).
# Rotation: docs/runbooks/secret-rotation.md.
AGENT_ENCRYPTION_KEYS="k1:<64-hex>,k2:<64-hex>"
AGENT_ENCRYPTION_KEY="<64-hex>"   # legacy single key; ignored when AGENT_ENCRYPTION_KEYS is set

# Email — sent via Gmail API (OAuth2), never from a server-setting login (Task B0).
# Team mail (notifications, digests, sign-in codes) goes from the grey account
# (PlatformConnection, info@team.marketing); mail to an agency's clients goes from
# the agency's own GOOGLE_GMAIL connection, else the grey account in the agency's
# name, else it isn't sent. Magnet is an agency like any other.

# Cron security. In production /api/email/digest, /api/email/send and /api/automations/tick
# refuse everyone until this is set, then answer only "Authorization: Bearer <CRON_SECRET>".
CRON_SECRET="your-cron-secret"

# node-cron scheduler (src/lib/scheduler.ts) runs only when NODE_ENV=production.
# Local dev shares the prod DB + API quotas, so it stays off unless you set:
# ENABLE_SCHEDULER_IN_DEV="true"

# AI task enrichment - optional, falls back to raw message text if not set
ANTHROPIC_API_KEY="sk-ant-..."

# AI Agents — embeddings (one of these required for KB ingestion)
VOYAGE_API_KEY="pa-..."        # preferred — voyage-3
OPENAI_API_KEY="sk-..."        # fallback — text-embedding-3-small @ 1024 dim

# AI Agents — self-hosted transcription (faster-whisper on the sidecar VPS).
# When BOTH are set, KB audio/video is transcribed there instead of the OpenAI
# Whisper API (no per-minute cost, no 25 MB cap). Unset → falls back to the
# OpenAI whisper-1 path (needs OPENAI_API_KEY). URL is the origin only (no
# /transcribe suffix). Service lives in the magnetos-claude-sidecar repo
# (transcribe-service/, co-deployed with the Claude Code sidecar).
TRANSCRIBE_SERVICE_URL="https://transcribe.magnetos.io"
TRANSCRIBE_SERVICE_TOKEN="..."

# Claude Code sidecar: every LLM text call in Automations and Tools runs here (Max subscription).
# CLAUDE_SIDECAR_URL must be https (plain http only for localhost). CLAUDE_SIDECAR_TOKEN is the
# platform's OWN caller secret on the sidecar (its SIDECAR_CALLERS "platform=" entry), not MagnetOS's.
# Every request is signed with it (src/lib/agents/skills/sidecar-request.ts); the sidecar refuses
# unsigned platform requests, replays and changed bodies, and rate-limits each caller (429).
# The URL is the sidecar's origin (no path): the platform's calls go to its own endpoint under it,
# /platform/run (MagnetOS uses /magnetos/run), and the sidecar refuses this key on any other path.
CLAUDE_SIDECAR_URL="https://api.magnetos.io"
CLAUDE_SIDECAR_TOKEN="..."
# The sidecar's own agent vars (AGENT_MCP_ORIGINS, AGENT_BILLING, ...) are documented in the
# claude-sidecar repo's CLAUDE.md.

# Agency agents: the platform's public /api/agent-mcp URL that the sidecar's agent calls while it
# works (src/lib/agency-agents/sidecar-run.ts). https (plain http only for localhost). Its origin
# must also be listed in the sidecar's AGENT_MCP_ORIGINS or the sidecar answers 400 "mcp url not allowed".
AGENT_MCP_URL="https://<platform host>/api/agent-mcp"

# AI Agents — agency identity, used in client update emails
AGENCY_NAME="Magnet Marketing SEO"   # appears as the email sign-off

# Analytics — read connection to the magnet source-of-truth Postgres.
# When unset, the /analytics page renders a "not configured" banner and skips queries.
MAGNET_DATABASE_URL="postgresql://reader:***@host:5432/magnet"

# Analytics admin writes — optional. When set, /analytics/clients edits/inserts use this
# write-capable role. Falls back to MAGNET_DATABASE_URL if unset (so upgrading the
# existing user's role works with no extra config).
MAGNET_DATABASE_URL_WRITE="postgresql://writer:***@host:5432/magnet"

# Agency Google sign-in (Settings → Agencies → Connect Google, every agency incl.
# Magnet): GBP, Ads manager, Gmail and Drive logins all use the platform OAuth
# client PLATFORM_GOOGLE_CLIENT_* above. Add
# ${NEXT_PUBLIC_APP_URL}/api/integrations/google/oauth/callback as its redirect URI.
# LSA / Google Ads calls: every agency's manager account (its GOOGLE_ADS
# connection). Since Sept 2026 Google grants Ads API access to the Cloud project
# behind PLATFORM_GOOGLE_CLIENT_ID (Basic access requested in Cloud Console), not
# to a developer token. Optional and legacy: when set, it is still sent as the
# developer-token header; unset, no header is sent.
PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN=""

# Analytics — Bing Webmaster Tools (Bing Search Console section).
# When unset, the Bing section renders a "not configured" notice and skips
# the network call. Get a key at https://www.bing.com/webmasters → Settings
# → API Access. Cached for 1 hour per site in-process.
BING_WEBMASTER_API_KEY="..."

# Analytics — Site Health (Core Web Vitals via PageSpeed Insights). Free key
# from Google Cloud → enable "PageSpeed Insights API" → Credentials → API key.
# When unset, the Site Health tab renders "not configured". Cached 12h per
# (site, strategy: mobile/desktop).
PAGESPEED_API_KEY="AIza..."

# DataForSEO (map rank grids, AI visibility, keyword research). One API login
# for the platform; agencies never see the name. Unset: Map grids and AI
# visibility say "not set up on this server" (team) and nothing is spent.
# AI visibility: up to 10 questions x 3 engines x $0.004 per monthly check.
DATAFORSEO_LOGIN=""
DATAFORSEO_PASSWORD=""

# HighLevel (GHL) integration — OAuth Marketplace app credentials.
# When CLIENT_ID / CLIENT_SECRET are unset, /admin/integrations/crm renders
# a setup checklist instead of an install button. Create the app at
# https://marketplace.gohighlevel.com/ → Manage → Secrets. The Redirect
# URL whitelist in the portal must include
# ${NEXT_PUBLIC_APP_URL}/api/integrations/crm/oauth/callback — HighLevel
# rejects any redirect URL containing "ghl", "highlevel", or
# "leadconnector", which is why every public route path uses "crm".
GHL_CLIENT_ID="..."
GHL_CLIENT_SECRET="..."
# HMAC shared secret for verifying inbound webhooks. Generate on the same
# Secrets page (Shared secret → Generate key). Required only when wiring
# webhooks (Phase 2) — leave unset until then.
GHL_WEBHOOK_SECRET="..."

# Prisma migrations — separate shadow DB on the same VPS
SHADOW_DATABASE_URL="postgresql://magnet:***@145.79.0.25:5432/platform_shadow"

# AI Image Generation — optional. Keys are usually managed in-app at
# /agents/settings (encrypted in the ApiKey table); these env vars are only
# fallbacks for the very first boot before any key is configured.
GOOGLE_GEMINI_API_KEY="..."          # for Gemini 2.5 Flash Image (Nano Banana)
# OPENAI_API_KEY is reused for gpt-image-1 / DALL·E 3 — same key as the LLM.

# Drive root where AI-generated images live: set it at /agents/settings (Image
# Generation section); unset → the Drive root of the house agency's Drive login.

# Inbox → Email Tasks (Cowork routine + Discord)
# The bearer token Cowork uses to call /api/inbox/*. Generate with
# `openssl rand -hex 32`. Required for the inbox routine to work.
INBOX_API_TOKEN="..."

# Discord webhook for new email-task notifications. Missing = silent
# no-op (Discord notifications skip; task creation still works).
DISCORD_WEBHOOK_EMAIL_TASKS="https://discord.com/api/webhooks/..."

# Discord webhook for meeting-notes routine. POSTs to /api/inbox/tasks
# from that routine include notifyChannel="meeting-notes" so they route
# here instead of the email-tasks channel. Missing = silent no-op.
DISCORD_WEBHOOK_MEETING_NOTES="https://discord.com/api/webhooks/..."

# Discord webhook for new/replied LSA leads. Missing = silent no-op.
DISCORD_WEBHOOK_LSA_LEADS="https://discord.com/api/webhooks/..."

# Discord webhook for new GBP reviews (Reputation Manager alerts, negatives
# first). Missing = silent no-op.
DISCORD_WEBHOOK_GBP_REVIEWS="https://discord.com/api/webhooks/..."

# Blog local posts: Google Maps Embed API key (free) for the map on LOCAL posts.
# Visible in page HTML: restrict it to the Maps Embed API. Unset → the "Find us on
# Google" link only.
GOOGLE_MAPS_EMBED_API_KEY="AIza..."

# Blog & Social video embeds: YouTube Data API v3 key (read-only; lists a client's
# uploads). Falls back to GOOGLE_API_KEY. Unset → the writer gets no videos.
YOUTUBE_API_KEY="AIza..."

# Blog YouTube upload: the platform's neutral Google OAuth web client under
# team.marketing (YouTube Data API v3 enabled). Redirect URI:
# ${NEXT_PUBLIC_APP_URL}/api/integrations/youtube/oauth/callback.
# Unset → Connect YouTube is refused. A project created after 2020-07-28 needs
# YouTube's API audit, else uploads are forced private.
PLATFORM_YOUTUBE_CLIENT_ID="..."
PLATFORM_YOUTUBE_CLIENT_SECRET="..."

# Blog Facebook & Instagram (Reels + posts): the platform's neutral Meta app
# under team.marketing (Business type) with Facebook Login for Business +
# Instagram. Redirect URI: ${NEXT_PUBLIC_APP_URL}/api/integrations/meta/oauth/callback.
# Unset → Connect Facebook is refused. Team members who connect clients must be
# app testers (standard access) unless the app passed App Review.
PLATFORM_META_APP_ID="..."
PLATFORM_META_APP_SECRET="..." # also signs appsecret_proof on every Graph call
META_GRAPH_VERSION="v24.0"     # optional

# Blog channels via OAuth (Blog settings → Other accounts). Each app's redirect URL:
# https://magnetos.io/api/integrations/<linkedin|pinterest|x|wordpresscom|blogger|tumblr>/oauth/callback
# A missing pair = that row shows "Not set up yet". See docs/superpowers/specs/2026-11-25-social-oauth-connections-design.md
LINKEDIN_CLIENT_ID="..."
LINKEDIN_CLIENT_SECRET="..."
LINKEDIN_COMPANY_PAGES="1"      # only after LinkedIn approves the Community Management API; else member profile only
LINKEDIN_API_VERSION="202609"   # optional, YYYYMM
PINTEREST_CLIENT_ID="..."
PINTEREST_CLIENT_SECRET="..."
PINTEREST_API_BASE="https://api-sandbox.pinterest.com"  # optional: trial-access apps can only write to the sandbox
X_CLIENT_ID="..."               # OAuth 2.0 client (confidential), pay-per-use credit
X_CLIENT_SECRET="..."
WPCOM_CLIENT_ID="..."           # WordPress.com app (developer.wordpress.com/apps)
WPCOM_CLIENT_SECRET="..."
GOOGLE_BLOGGER_CLIENT_ID="..."  # Google OAuth client with the Blogger API enabled
GOOGLE_BLOGGER_CLIENT_SECRET="..."
TUMBLR_CLIENT_ID="..."          # OAuth consumer key
TUMBLR_CLIENT_SECRET="..."

# Discord webhook for white-label call lead failures. Missing = no-op.
DISCORD_WEBHOOK_AGENCY_LEADS="https://discord.com/api/webhooks/..."

# Discord webhook for the Monthly highlights automation's end-of-run summary
# (set the automation's Discord channel to "monthly-highlights"). Missing = no-op.
DISCORD_WEBHOOK_MONTHLY_HIGHLIGHTS="https://discord.com/api/webhooks/..."

# Discord webhook for the Blog & Social automation run digest. Missing = no-op.
DISCORD_WEBHOOK_BLOG_SYNDICATION="https://discord.com/api/webhooks/..."

# Video editor (Tools → Video editor). Optional override of the fixed "Video Editor"
# Drive folder where edited videos are saved. Source caps + the sidecar run timeout
# (keep STUDIO_RUN_TIMEOUT_MS equal to the sidecar's). Discord run digest optional.
VIDEO_EDITOR_DRIVE_ROOT="<drive folder id>"
VIDEO_EDITOR_MAX_FILES=200
VIDEO_EDITOR_MAX_TOTAL_BYTES=4294967296
VIDEO_EDITOR_MAX_FILE_BYTES=2147483648
STUDIO_RUN_TIMEOUT_MS=3600000
DISCORD_WEBHOOK_VIDEO_EDITOR="https://discord.com/api/webhooks/..."

# Reserved for future wiring — not used in v1. The notifier supports
# these channels but the call sites aren't built yet.
# DISCORD_WEBHOOK_CLIENT_REQUESTS="..."
# DISCORD_WEBHOOK_WHATSAPP_TASKS="..."

# Vault (Vaultwarden via vault-bridge on srv1176248). Unset → legacy plaintext
# writes, reveal reads legacy values, no collections created. Responses are
# always redacted regardless.
VAULT_BRIDGE_URL="https://vault-bridge.srv1176248.hstgr.cloud"
VAULT_BRIDGE_TOKEN="..."          # collections, client logins, client reveal
VAULT_BRIDGE_AGENCY_TOKEN="..."   # company list + reveal only (different secret)
VAULTWARDEN_WEB_URL="https://vaultwarden-g3bj.srv1176248.hstgr.cloud"

# SEO Utils import (map grids): the read-only seo-utils-bridge on srv1176248
# (runbook: docs/seo-utils-bridge-runbook.md). Unset → the nightly import is a
# silent no-op and the Map rankings card doesn't show. Same token as the bridge's
# /etc/seo-utils-bridge/bridge.env.
SEO_UTILS_BRIDGE_URL="https://seo-utils-bridge.srv1176248.hstgr.cloud"
SEO_UTILS_BRIDGE_TOKEN="..."

# Stripe — live billing status on the Clients Page (/analytics/clients).
# When unset, the Clients Page falls back to manually-entered billing pills
# (silent no-op). Read-only usage: subscriptions + invoices + customer
# delinquency, batched and cached ~10 min.
STRIPE_SECRET_KEY="sk_live_..."
# Reserved for the future webhook phase (real-time push) — unused today.
# STRIPE_WEBHOOK_SECRET="whsec_..."
```

### Operations (health, Redis, dead-man pings)

`GET /api/health` is public and returns only `{ ok, db, redis }` (`ok` / `fail` / `skipped`): 200 when healthy, 503 otherwise (Railway healthcheck). DB check has a 2 s timeout.

```bash
# REQUIRED when NODE_ENV=production: missing -> /api/health 503 and BullMQ workers
# are not started (no silent inline fallback). Unset in local dev (health: redis "skipped").
# The connections reconnect forever with a capped backoff (0.5 s steps, max 10 s): during
# a Redis outage /api/health is 503, enqueues fail fast, workers wait; once Redis is back,
# health is 200 again and the workers resume without a restart (src/lib/platform/redis-options.ts).
REDIS_URL="redis://..."
# One per nightly job, Healthchecks.io-style URL; unset = no ping. Name is upper-cased,
# non-alphanumerics become "_" (heartbeat("analytics-fetch") -> HEARTBEAT_URL_ANALYTICS_FETCH).
HEARTBEAT_URL_OVERDUE="https://hc-ping.com/..."
HEARTBEAT_URL_RETENTION="https://hc-ping.com/..."
HEARTBEAT_URL_ANALYTICS_FETCH="https://hc-ping.com/..."
# Analytics maintenance (Task C5): partition monitor, monthly retention, month-close VACUUM, weekly ANALYZE.
HEARTBEAT_URL_ANALYTICS_PARTITIONS="https://hc-ping.com/..."
HEARTBEAT_URL_ANALYTICS_RETENTION="https://hc-ping.com/..."
HEARTBEAT_URL_ANALYTICS_VACUUM="https://hc-ping.com/..."
HEARTBEAT_URL_ANALYTICS_ANALYZE="https://hc-ping.com/..."
```

### Analytics store (analytics_* schemas)

Login roles from `analytics-db/bootstrap-roles.sql` (run once per environment by a superuser;
`analytics-db/README.md`). Each URL must name this environment's `platform_*` database
(`src/lib/analytics-store/db.ts` refuses anything else) and uses the same TLS policy as
`DATABASE_URL` (`PGSSLROOTCERT`). Pools are lazy: unset URLs only fail when used.

```bash
ANALYTICS_WRITER_URL="postgresql://analytics_<env>_writer:<pw>@HOST:5432/platform_<env>"  # fetch worker (withWriter)
ANALYTICS_READER_URL="postgresql://analytics_<env>_reader:<pw>@HOST:5432/platform_<env>"  # team reads (withReader)
ANALYTICS_TENANT_URL="postgresql://analytics_<env>_tenant:<pw>@HOST:5432/platform_<env>"  # agency reads, RLS (withTenantRead)
# Maintenance login (Task C5): a login of the migration role, which owns the analytics tables and
# their partitions. DETACH PARTITION ... CONCURRENTLY, DROP, VACUUM (FREEZE, ANALYZE) and parent
# ANALYZE need the owner, so the writer can't run them. Unset = those steps are skipped with a
# warning and the job reports a failure (no heartbeat). Personal-field nulling, the dictionary
# prune and ensure_partitions() run as the writer either way.
# Not needed while prod runs fetch-only (OUTBOUND_MODE=off + ANALYTICS_FETCH=on: maintenance waits
# for live); set it before switch-over. Same login as MIGRATE_DATABASE_URL, node-postgres form
# (TLS from PGSSLROOTCERT, no Prisma ssl* parameters).
ANALYTICS_MAINT_URL="postgresql://platform_<env>_migrate:<pw>@HOST:5432/platform_<env>"
# Backfill throttle (Task C5): hours window in server UTC (may wrap midnight; default all day,
# 00:00-24:00, since history is only 60 days; Jom 2026-12-05) and the database size in GB
# (pg_database_size) at which backfills pause (default 50).
ANALYTICS_BACKFILL_HOURS=""
ANALYTICS_BACKFILL_MAX_DB_GB="50"
# analytics-fetch jobs in flight (default 8, max 32). Loads are capped at 3 at once regardless (writer pool 4).
ANALYTICS_FETCH_CONCURRENCY="8"
# Share of planned sources (login skips excluded) that must be loaded through their nightly window
# by the 13:30 UTC freshness check for the analytics-fetch heartbeat to ping (default 0.95).
ANALYTICS_FRESHNESS_MIN_SHARE="0.95"
# Test-only: migration-role URL for `npm run test:analytics-roles` (with the three URLs above).
# Unset = the suite skips; never point it at prod.
ANALYTICS_TEST_DATABASE_URL=""
# on = outside live, start only the analytics-fetch worker and its planner (nightly plan +
# backfill; pre-launch backfill). Fetches only read from the source APIs; HighLevel waits for
# live. Unset/anything else = off. Prod's first deploy leaves it UNSET: connect the logins, run
# `npm run analytics:smoke` in the container (one real fetch per kind, loads nothing, exit 0),
# compare its totals with each source's UI, and only then set ANALYTICS_FETCH=on (final review I-2).
# backfill = outside live, only the 60-day backfill of newly linked sources (every 10 minutes, and
# right after an id is linked): no fetch worker, no nightly plan, no freshness check (Jom, 2026-12-05).
# One-off instead: `npm run analytics:backfill` in the container (below).
ANALYTICS_FETCH=""
# on = outside live, start only the agency-agent worker (portal agent chat runs). No scheduler, no
# sender; Drive saves pass only for agent deliverables (reason "agent-deliverable") and team agent
# uploads, notes and transcripts through /api/team-mcp (reason "agent-upload"; the transcribe worker
# starts with the agent worker), every other outbound channel stays refused. Needs Redis in
# production. Unset/anything else = off, and sends fail with "Agents are not running right now."
# In live the worker always starts.
AGENTS=""
# Agent runs in parallel across all agencies (default 2). Every agency, Magnet Marketing included,
# gets one run of its own at a time. Our team's runs are counted apart, over all agencies together,
# and take at most this number minus one, so they never fill every place. With 1, a team run can
# still hold the only place and an agency waits for it. Must not be higher than the sidecar's SIDECAR_AGENT_MAX,
# or the sidecar refuses the extra runs as busy. In-process counters: single instance.
AGENT_MAX_CONCURRENT="2"
# Public URL of the agent MCP server the sidecar calls back (e.g. https://<app>/api/agent-mcp).
AGENT_MCP_URL=""
```

### Operator scripts (one-off, run in the Railway container with `railway ssh`)

```bash
# scripts/create-admin.ts (npm run admin:create -- --email <addr> --name <name>): the first ADMIN
# on an empty database. Unset = a strong password is generated and printed once (store it in
# Vaultwarden). Set = used as is (min 12 characters, not a demo password); never pass it as an argument.
ADMIN_PASSWORD=""
# scripts/analytics-backfill.ts (DATABASE_URL="$MIGRATE_DATABASE_URL" DB_POOL_MAX=2 npm run analytics:backfill
# [-- --client <id>]): loads the last 60 days for every linked source that lacks them, then exits.
# No env of its own; ignores ANALYTICS_BACKFILL_HOURS, keeps the ANALYTICS_BACKFILL_MAX_DB_GB check.
```

**Deployment:** App runs on **Railway** (Docker). `vercel.json` crons do **not** run — email digests are scheduled via `node-cron` inside `instrumentation.ts`.

**Note:** Google Drive work runs on the owning agency's `GOOGLE_DRIVE` connection, else the grey account's Drive (Magnet included; team work with no client belongs to the house agency).

### Removed server-setting logins (Task B0)

Magnet Marketing is a regular agency: it connects its Gmail, Drive, GBP, Ads manager, WhatsApp (Whapi) and LSA portal session on its agency page. The names below must not be read by app code; `src/lib/__tests__/no-server-logins.test.ts` fails if any appears in `src/` (it parses every line marked `# removed`). Delete them from every environment.

```env
GMAIL_CLIENT_ID                          # removed: Magnet's GOOGLE_GMAIL / GOOGLE_DRIVE agency connections; team mail from the grey account
GMAIL_CLIENT_SECRET                      # removed
GMAIL_REFRESH_TOKEN                      # removed
GMAIL_USER_EMAIL                         # removed
GOOGLE_GBP_CLIENT_ID                     # removed: Magnet's GOOGLE_GBP agency connection (else grey)
GOOGLE_GBP_CLIENT_SECRET                 # removed
GOOGLE_GBP_REFRESH_TOKEN                 # removed
GOOGLE_ADS_CLIENT_ID                     # removed: Magnet's GOOGLE_ADS agency connection
GOOGLE_ADS_CLIENT_SECRET                 # removed
GOOGLE_ADS_REFRESH_TOKEN                 # removed
GOOGLE_ADS_DEVELOPER_TOKEN               # removed: PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN
GOOGLE_LSA_MANAGER_CUSTOMER_ID           # removed: the manager id on Magnet's GOOGLE_ADS connection
GOOGLE_AGENCY_GBP_CLIENT_ID              # removed: PLATFORM_GOOGLE_CLIENT_* signs in every agency
GOOGLE_AGENCY_GBP_CLIENT_SECRET          # removed
GOOGLE_AGENCY_ADS_CLIENT_ID              # removed
GOOGLE_AGENCY_ADS_CLIENT_SECRET          # removed
GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID  # removed: /agents/settings (SystemSettings) only
META_APP_ID                              # removed: PLATFORM_META_APP_ID
META_APP_SECRET                          # removed: PLATFORM_META_APP_SECRET
GOOGLE_YOUTUBE_CLIENT_ID                 # removed: PLATFORM_YOUTUBE_CLIENT_ID
GOOGLE_YOUTUBE_CLIENT_SECRET             # removed: PLATFORM_YOUTUBE_CLIENT_SECRET
WHATSAPP_PROVIDER                        # removed: every number is an agency's Whapi connection (Magnet's in FULL mode)
WHAPI_API_TOKEN                          # removed: Magnet's WHATSAPP agency connection
WHAPI_WEBHOOK_SECRET                     # removed: agency webhook URL /api/whatsapp/webhook/agency/<id>?t=
```

Kept on purpose (not a Magnet login): `GHL_CLIENT_*` / `GHL_WEBHOOK_SECRET` (the HighLevel Marketplace app agencies install), `DISCORD_WEBHOOK_*` (the platform team's own alert channels), `WHAPI_BASE_URL` (API host), `HOUSE_SENDER_NAME` / `AGENCY_NAME` (display names). CallRail never had a server-setting key.

# Discord webhook for the platform health digest (operator console): new or
# long-unresolved platform problems, hourly at minute 20, grouped by agency.
# Missing = no alert. Sent only via notifyDiscord, so nothing goes out while
# OUTBOUND_MODE=off.
DISCORD_WEBHOOK_PLATFORM_HEALTH="https://discord.com/api/webhooks/..."

# AI usage alerts (daily 14:00 UTC, same Discord channel as the health digest).
# A single Claude call costing at least this many dollars (API-equivalent) is
# listed once. Default 5; an invalid value falls back to 5.
AI_USAGE_LARGE_CALL_USD=5
# Alert (at most once a UTC day) when the last 7 days cost more than this many
# dollars. Unset = no weekly budget alert.
AI_USAGE_WEEKLY_BUDGET_USD=
