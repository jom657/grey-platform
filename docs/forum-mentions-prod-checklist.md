# Forum Mentions Automation — Production Deploy Checklist

Local E2E is proven (local MagnetOS → local sidecar). Production is **Railway MagnetOS → VPS sidecar (`api.magnetos.io`)**. Both talk over the public internet, so reachability is fine; the work is config + deploying the sidecar fixes.

## A. MagnetOS (Railway)

- [ ] Merge `feat/automations-ui` → `staging` → `main`, push (see "Unmerged work" below).
- [ ] Railway env vars:
  - `CLAUDE_SIDECAR_URL=https://api.magnetos.io` (the VPS sidecar — **not** localhost)
  - `CLAUDE_SIDECAR_TOKEN=<shared secret>` — must equal the VPS `SIDECAR_BEARER_TOKEN`
  - `MCP_SCRAPER_KEY=<mcpscraper key>` — required for `serp_search` (runs on MagnetOS)
  - `DISCORD_WEBHOOK_FORUM_MENTIONS=<webhook>` — optional, for the daily digest
  - `N8N_SHEETS_WEBHOOK_BASE=<url>` — optional, for the Google-Sheet mirror
- [ ] DB migration: the `automations` migration is already applied (dev+prod share the VPS Postgres). Confirm `prisma migrate deploy` runs in the Railway build.
- [ ] Seed: `scripts/seed-forum-mentions-skill.ts` — already run against the shared DB, so the `Automation` + `forum_mentions_finder` skill row exist. Re-run only if you change the seeded prompt.
- [ ] Create an `AgentAccessKey` at `/admin/api-keys` for the sidecar's `.mcp.json` (below).

## B. VPS sidecar (`api.magnetos.io`)

- [ ] Pull latest `claude-sidecar` (commit with the `run.ts` fixes: skip-permissions, error surfacing, token handling).
- [ ] `.env` on the VPS:
  - `PORT=8787` (behind Traefik)
  - `SIDECAR_BEARER_TOKEN=<shared secret>` — equals Railway `CLAUDE_SIDECAR_TOKEN`
  - `CLAUDE_CODE_OAUTH_TOKEN=<from \`claude setup-token\`>` — **required on the VPS** (no interactive login there); use a fresh, non-expired token
  - `RUN_TIMEOUT_MS=300000`
- [ ] `.mcp.json` on the VPS (gitignored — create it there), pointing at **prod** MagnetOS MCP:
  ```json
  { "mcpServers": { "magnetos": { "type": "http",
      "url": "https://<APP_URL>/api/mcp?api_key=<AgentAccessKey>" } } }
  ```
  (Use the Railway app URL, **not** `localhost:3000`.)
- [ ] `claude` CLI installed on the VPS and the OAuth token valid.
- [ ] Restart the sidecar (`docker compose up -d --build` / `pm2 restart`) — `.env`/`.mcp.json` changes need a restart.
- [ ] Health check: `curl https://api.magnetos.io/health` → `{"ok":true}`.

## C. Flip it on

- [ ] `/automations/forum-mentions` → **Clients** → enroll clients (each must have AI Context).
- [ ] **Settings** → confirm cron (`0 18 * * *` = 2 AM PHT), SERP provider, digest channel, and the Instructions.
- [ ] Enable the automation (toggle on the hub).
- [ ] Smoke test: **Run** one enrolled client → a thread lands in **Results** (or a legit "no new threads").

## D. Gotchas (learned during local E2E)

- Headless `claude` **hangs "waiting on permission"** without `--dangerously-skip-permissions` (now in `run.ts`).
- Expired `CLAUDE_CODE_OAUTH_TOKEN` → 401 retry loop → timeout. Regenerate with `claude setup-token`.
- `serp_search` needs `MCP_SCRAPER_KEY` **on MagnetOS**, not the sidecar.
- mcpscraper captchas transiently and nests results under `result.organicResults`; the adapter now retries + parses correctly.
- Claude subscription **programmatic usage cap** ("out of extra usage" / `rate_limit`) throttles runs. A daily fan-out over many enrolled clients can burn it fast — stagger, cap enrolled clients, or watch usage.
- Sidecar `.env` changes require a **restart** (`tsx watch`/pm2/docker only reload code, not env).

## E. Local → back to normal

- [ ] Revert local `mm-tracker/.env` `CLAUDE_SIDECAR_URL` to the VPS (backup at `.env.bak.sidecar`), or keep a separate local env.

## Unmerged work (as of this checklist)

On `feat/automations-ui`, not yet on `staging`/`main`:
- editable instructions + SERP provider in Settings
- manual per-client "Run now"
- Clients tab redesign (search/filter, inline AI-context edit, per-client run logs)
- SERP adapter fix (nested parse + captcha retry)
- tightened seed instructions (force both Reddit + Facebook)
