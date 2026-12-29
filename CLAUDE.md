# CLAUDE.md

Guidance for Claude Code in this repository. Kept short on purpose: feature detail lives in path-scoped rules under `.claude/rules/` that load when you touch that feature's files. **Before planning or changing a feature, read its rules file from the index below** (planning chats may not have opened its files yet).

## Project

**The grey-label platform** (working name only; the platform name comes from `PLATFORM_NAME`, don't invent a brand). A multi-agency app our team uses to run every agency and every agency's clients. **Every agency, Magnet Marketing included, is a tenant**; the platform team account (ADMIN / MANAGER / MEMBER) sees all agencies. Agencies get a portal that shows only their own clients. Spec: `docs/superpowers/specs/2026-11-28-grey-label-platform-design.md`; plan: `docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md`; setup: `docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md`.

**No MagnetOS data, ever (Jom, 2026-12-01).** The platform never reads from or writes to MagnetOS's database or the "magnet" analytics database: no runtime connection, no one-time copy at switch-over, no migration of its data. Magnet Marketing is onboarded fresh like any agency; its clients are created in the platform and its analytics are pulled from the source APIs (Google, Ads, Meta, HighLevel, CallRail) into the platform database's `analytics_*` schemas. Only MagnetOS **code** comes over (via git). Any plan, spec or task that reads MagnetOS data is wrong; flag it.

**Magnet Marketing is a regular agency (Jom, 2026-12-01).** It connects its own Google, Ads, Gmail, Meta, HighLevel and CallRail on its agency page like any agency. Server-setting logins (`GMAIL_*`, `GOOGLE_GBP_*`, `GOOGLE_ADS_*`, `GOOGLE_AGENCY_*`, house Drive, `META_APP_*`, `GOOGLE_YOUTUBE_CLIENT_*`, house WhatsApp) and house-only credential branches are removed (Task B0): the names are marked `removed` in `docs/environment-variables.md` and `src/lib/__tests__/no-server-logins.test.ts` fails if app code reads one. Don't add new uses.

**Operations (Jom, 2026-12-01):** platform databases are new `platform_*` databases on VPS 1's existing Postgres server (shared with MagnetOS until switch-over: no server restarts or preload changes). Backups are designed but not running until Jom picks a storage target. See `docs/superpowers/specs/2026-12-01-platform-operations-design.md`.

This repo is a full copy of MagnetOS's code with history: `upstream` = `jom657/mm-tracker` (live MagnetOS, keeps running until switch-over), `origin` = `jom657/grey-platform`. Pull MagnetOS fixes with `git fetch upstream; git merge upstream/staging`. Feature docs (`.claude/rules/`, `docs/`) still describe MagnetOS and are kept close to upstream so merges stay clean; where they say "MagnetOS", read "the platform".

Stack: Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + PostgreSQL, NextAuth 5 (credentials, JWT; roles ADMIN / MANAGER / MEMBER / CLIENT, plus AGENCY planned), Zustand, React Hook Form + Zod, shadcn/ui + Tailwind 4, @dnd-kit, BullMQ + Redis, node-cron.

Main areas: Kanban project management (subprojects, tasks, comments, attachments), WhatsApp group integration, team chat, email notifications + digests, AI Agents (`/agents`), Analytics (`/analytics`; inherited code reads the "magnet" Postgres, which is being replaced by the `analytics_*` schemas and must not be used), Automations run on the Claude Code sidecar (Blog & Social, Photos, SEO Autopilot, Monthly highlights), Tools (Content, Photos, SEO Fixes, Video editor, LSA, GBP, Vault, SEO Utils), External API + MCP server, agencies.

## Commands

Don't run `npm run dev`, `npx prisma ...` or `npm test` unless `.env` points at a `platform_*` database (locally `platform_dev` / `platform_shadow`) and sets `OUTBOUND_MODE=off`. If you can't confirm that, stop and ask.

```bash
npm run dev          # dev server (localhost:3000)
npm run build        # production build
npm run lint         # ESLint
npx tsc --noEmit     # type check
npm test             # Jest
npm run db:seed      # seed demo data
```

## Architecture

- Pages (Server Components) → Server Actions (`src/actions/`) → Prisma → PostgreSQL on a self-managed VPS (`145.79.0.25`). Databases (all on VPS 1's Postgres server): `platform_dev` (development, reached from the dev machine through an SSH tunnel), `platform_shadow` (Prisma scratch), `platform_staging` (database only, no deploy: demo seed, canary agencies and test accounts; never real grants, never MagnetOS data), `platform_prod` (created empty, migrated by `prisma/deploy-migrate.ts` as `MIGRATE_DATABASE_URL`; Magnet onboarded here; first admin via `npm run admin:create`, never the seed). Each holds its own analytics in `analytics_*` schemas (plain SQL migrations, not Prisma). **Never connect to MagnetOS's database or the "magnet" analytics database**, only databases named `platform_*` (startup guard `assertPlatformDatabase`).
- All mutations go through `src/actions/`. Actions check auth with `auth()`, `requireAdminOrManager()` or `requireProjectMembership(projectId)`, validate input, then `revalidatePath()`.
- REST routes and MCP tools that write share one helper in `src/lib/` (never two copies of the write logic).
- Background work: BullMQ workers booted from `instrumentation.ts`. The inline fallback when Redis is down is for local development only; prod requires Redis (`noeviction`, AOF) and reports unhealthy without it (operations design §9, Task O2). Connections reconnect forever with a capped backoff (`src/lib/platform/redis-options.ts`): producers (queues, rate limits, health) fail fast while it is down, Workers use `getWorkerRedisConnection()` and resume by themselves. Cron jobs live in `src/lib/scheduler.ts`. **Single Railway instance**: schedulers, in-memory broadcasters and rate limits assume one replica.
- Deployed on **Railway** (Docker): one service, `platform-prod` (own Redis), deploys `main` only; **no staging deploy** (Jom, 2026-12-02), CI on `staging`/`main` is the gate. First deploy: setup runbook Step 9 (`MIGRATE_DATABASE_URL` required, `bootstrap-roles.sql` with `env=prod` by a superuser, `ANALYTICS_FETCH` unset until `npm run analytics:smoke` passes). `vercel.json` crons do not run.
- **Safe mode:** `OUTBOUND_MODE` = `off` | `test` | `live`, default `off` (unset or unknown = `off`). `off`: no schedulers/workers, every outbound send refused (email, WhatsApp, GBP, LSA, social, WordPress, CRM, CallRail, Discord, YouTube); `test`: only to `OUTBOUND_TEST_ALLOWLIST`. **Nothing reaches real clients until switch-over**; only switch-over sets `live`. The guard sits at the send layer (Phase 1 Task 2), not in the UI. One exception (Task C5): `ANALYTICS_FETCH=on` outside `live` starts only the `analytics-fetch` worker and its planner (nightly plan + backfill; `src/lib/analytics-store/jobs.ts`), since it only reads from the source APIs (pre-launch backfill); no scheduler, no sender, and HighLevel isn't fetched until `live`. `ANALYTICS_FETCH=backfill` starts only the 60-day backfill of newly linked sources (no nightly fetch); `npm run analytics:backfill` runs it once from the container. Same shape for agency agents: `AGENTS=on` outside `live` starts only the `agency-agent` worker (portal agent chat; no scheduler, no sender), and Drive writes pass only with `reason: "agent-deliverable"` (or `reason: "agent-upload"`, files the team's agents upload through `/api/team-mcp`, under the same `AGENTS=on` rule; the transcribe worker starts where the agent worker starts); every other channel stays refused.
- **Webhooks stay pointed at MagnetOS until switch-over** (WhatsApp/Whapi, CallRail, Stripe, Google OAuth, GHL, n8n). Don't repoint any.
- Directory map and key components: `docs/architecture.md`. Env vars: `docs/environment-variables.md`. API docs: `MM-Task-Tracker.md`, `docs/API-REFERENCE.md`, `docs/MCP-REFERENCE.md`. Specs and plans: `docs/superpowers/`.

## Gotchas that apply everywhere

- **Migrations** run only against `platform_*` databases. Never write `migration.sql` with PowerShell `Set-Content` (the BOM breaks it, P3018); use the Write tool on a new file. Shadow DB for `prisma migrate dev`: `platform_shadow` on the same VPS. pgvector lives in the `extensions` schema.
- Prisma client is generated into `src/generated/prisma/`.
- **Credentials are never returned.** Client passwords live in `ProjectOverview.sectionData` credential rows and in Vaultwarden. Every read path runs through the redact helpers in `src/lib/vault/redact.ts`; never add one that returns raw `sectionData`.
- **No agency's client uses another agency's logins**, and Magnet's server-setting logins are on their way out (Magnet becomes a regular agency, Task B0). Since Task E2, every agency's clients get automatic email and portal access in their own agency's name, after a 7-day notice (grey-label rules 2 and 3). See the grey-label rules under Dev Workflow and `.claude/rules/white-label.md`.
- **Claude Code sidecar** (`CLAUDE_SIDECAR_URL`) runs `claude -p` on the agency's Max subscription. **Every LLM text call in Automations and Tools, existing and future, goes through it** (`runSidecarPrompt`, a short label as `skillName`, the full prompt), client-facing outputs included (GBP replies and posts, LSA replies). Never the Anthropic API key, OpenRouter or OpenAI chat there, and no API fallback: on failure use the feature's safe fallback (template, or throw and keep it queued). Embeddings, transcription and image generation keep their providers. The AI Agents module (agent chat, memory, client updates, WhatsApp task agent) still uses the provider layer and stays team-facing.
- Voyage embeddings are called via REST `fetch`, not the `voyageai` SDK (its ESM build crashes Node).
- **The magnet analytics DB is off-limits.** It is MagnetOS's live database; inherited code that reads it (`src/lib/magnet/*`) or writes it (`magnetExecute`, Magnet sync, `tools/gbp-ingest`) is being removed (plan `2026-12-01-grey-parity-and-scale.md`). Never set `MAGNET_DATABASE_URL*`, never add a new use, and read analytics from the `analytics_*` schemas instead.
- "Active client" = `ClientAccount.status` ACTIVE (not cancelled). (`magnetClientId` is legacy and goes away with the magnet DB.)
- Fonts load from `src/app/fonts/` via `next/font/local`. Don't switch back to `next/font/google` (a failed download fails the Railway build).

## Feature index

Each file lists the code paths it loads for. Read it before working on that feature.

| Feature | Rules file |
|---|---|
| Database models (summary; truth is `prisma/schema.prisma`) | `.claude/rules/database.md` |
| Server actions overview | `.claude/rules/server-actions.md` |
| UI / theming (also `docs/ui-patterns.md`) | `.claude/rules/ui.md` |
| White-label agencies | `.claude/rules/white-label.md` |
| AI Agents module + Project ↔ AI | `.claude/rules/ai-agents.md` |
| Analytics module, project Analytics tab, Monthly highlights, GBP performance, SEO Utils map grids, platform map grids | `.claude/rules/analytics.md` |
| Analytics KPIs + Health Score | `.claude/rules/analytics-scoring.md` |
| Analytics UI (source switcher, files, design) | `.claude/rules/analytics-ui.md` |
| Blog & Social automation, Tools → Content | `.claude/rules/blog.md` |
| Blog video, YouTube, Facebook/Instagram, LinkedIn/Pinterest/X/WordPress.com/Blogger/Tumblr connections, Placements | `.claude/rules/blog-media-social.md` |
| Photo Optimization | `.claude/rules/photos.md` |
| SEO Autopilot (Tools → SEO Fixes) | `.claude/rules/seo-autopilot.md` |
| Video editor | `.claude/rules/video-editor.md` |
| Vault credentials | `.claude/rules/vault.md` |
| LSA auto-reply | `.claude/rules/lsa.md` |
| HighLevel (CRM) + GHL MCP tools | `.claude/rules/highlevel.md` |
| WhatsApp | `.claude/rules/whatsapp.md` |
| Email notifications (Gmail API) | `.claude/rules/email.md` |
| Inbox → Email Tasks + email reply drafts | `.claude/rules/inbox-email-tasks.md` |
| Client request tickets | `.claude/rules/client-tickets.md` |
| Per-task email templates | `.claude/rules/task-email-templates.md` |
| Onboarding auto-provisioning | `.claude/rules/onboarding-provisioning.md` |
| Google Drive | `.claude/rules/google-drive.md` |
| External API (`/api/ext`) + MCP server (`/api/mcp`) | `.claude/rules/external-api-mcp.md` |
| Muse connector | `.claude/rules/muse.md` |
| Platform health (Health, Onboarding, problems, Discord digest, team nav) | `.claude/rules/platform-health.md` |
| Agency workspace (client board, Add clients, reporting login), client reports (`/r/[token]`, `/my-report`), client surfaces | `.claude/rules/agency-workspace.md` |
| Client access page (`/access/[token]`, grants + verification) | `.claude/rules/agency-workspace.md` |
| Agency portal settings (tabs, connected accounts, agency users and invites, Run now switches) | `.claude/rules/agency-portal-settings.md` |
| Agency projects (shared client projects, portal Projects page) | `.claude/rules/agency-tasks.md` |
| Agency agents (agent MCP `/api/agent-mcp`, run tokens, agent tools) | `.claude/rules/agency-agents.md` |
| AI agent access levels (AGENCY and TEAM chats, what agencies see of our team's work, run places, limits) | `.claude/rules/agent-access.md` |
| Agency tool pages (portal Business Profile, LSA, Content, SEO Fixes, Map grids pages; shared write helpers; Run now limit; team overviews) | `.claude/rules/agency-tool-pages.md` |
| Team agent MCP (`/api/team-mcp`, team keys, client files, transcripts) | `.claude/rules/team-agent-mcp.md` |
| Client start form (`/start/[token]`, common questions, agency customisation, approval by agency staff and the team) | `.claude/rules/start-form.md` |
| Websites (our team's website builds, `/websites`, the builder's format and local stand-in) | `.claude/rules/websites.md` |

When you add a feature, add its section to a rules file with `paths:` frontmatter (or a new file) and one row here. If it changes what a user sees or clicks, also update the user guide `public/guide/index.html` (served at `/guide` with no login; only the team sidebar links it; written for non-technical readers; how-to comment at the top of the file) and add a line to its "What changed" list. Keep each rules file under 40,000 characters (past that, Claude only gets the start of it).

**API changes always update the API docs (Jom, 2026-12-17).** When you add, change or remove an endpoint or tool in `/api/team-mcp`, `/api/mcp` or `/api/ext`, update its docs in the same change. Settings → API Docs builds the team tools from the code (give every argument a `.describe()`); the older API's page (`src/components/admin/api-docs-content.tsx`) and `docs/MCP-REFERENCE.md` are edited by hand. Tests fail when something is missing. API docs are for our team only: never in the agency portal, a client page or the public guide.

## Conventions

- Path alias `@/*` → `src/*`.
- Components: PascalCase filenames. Functions/variables: camelCase. Other files: kebab-case.
- UI must work in **both light and dark mode**. Use semantic tokens (`bg-card`, `text-foreground`, `border-border`), never hardcoded hex or `rgba(255,255,255,X)`. Read `docs/ui-patterns.md` before new UI.
- `<main className="app-canvas ...">` is the only scroll container; don't add `overflow-auto` to page wrappers. Atmosphere is painted on `body::before/::after`, never on `<main>`.

## Dev Workflow

### Reuse before building
Before designing or planning any new feature, skill, prompt or integration, **search GitHub (and the web) for open-source projects and Claude Code skills that already do it**. Check our own skills too (`.claude/skills/` here and in the `claude-sidecar` repo). Compare the options (fit for local-service SEO clients, license, stars and activity, how much would need trimming) against building it ourselves, and say which you recommend and why. Prefer adapting a proven project or skill: vendor a pinned snapshot, keep its LICENSE/NOTICE + attribution, and trim it to our use. Write from scratch only when nothing suitable exists or adapting would cost more than building.

### Grey-label rules (every feature)
Spec §6.4–6.6 and §8. Several helpers below are planned in Phase 1 (task numbers given) and may not exist yet; check before relying on them. Put a **"White label"** heading in every spec/plan answering these (or say in one line why the feature doesn't apply), and raise anything unclear with the user before building:

1. **Whose accounts?** Resolve in this order: **the agency's own `AgencyConnection` → the platform grey account (`info@team.marketing`, `PlatformConnection`, Task 6) → fail.** (Magnet is treated exactly like every other agency since Task B0: `resolveAgencyGoogle` in `src/lib/agencies/google.ts`. Planned, parity design §6.1: a per-client level first, `resolveClientLogin`.) An agency's own login that is BROKEN fails (`AgencyConnectionError`), it doesn't drop to the grey account. Grey fallback covers Google (GBP, Gmail, Drive, Search Console, GA) and Google Ads, where grey Ads is the platform's manager account linked to the client's Ads account, usable only once the client accepts the link (`linkStatus` ACTIVE; parity spec §6.1, Task B3). There is still no grey WhatsApp, so WhatsApp needs the agency's own connection or fails. One resolver implements this order; don't add another.
2. **Sender:** client email goes through `pickSender(context)` (`src/lib/platform/sender.ts`, Task E1), with the client account or project as `context` (required), never the recipient: the agency's own Gmail (`AgencyConnection` GOOGLE_GMAIL) → else the grey account `info@team.marketing` in the agency's name with Reply-To `Agency.replyToEmail` → else NONE: not sent, logged, no fallback. Magnet goes the same way. Team mail (`TEAM_EMAIL`) goes from the grey account in the platform's name. Never an env Gmail.
3. **Does it reach the client?** Yes, by email and the client portal, in the agency's name (Task E2): client email is on for an agency when it has a sender, a `replyToEmail`, and now ≥ `Agency.clientEmailStartsAt` (set to now + 7 days the first time it can send; the agency page and portal show the notice; `src/lib/agencies/client-email-notice.ts`). Same rule for every agency, Magnet included. The notice holds only automatic mail: mail the recipient asked for (sign-in codes, password resets) or a team member sent by clicking invite is `kind: "requested"` on the send context and goes out during the notice, but still needs a sender (none → the sign-in page says "Your sign-in email isn't set up yet, contact your agency") and still obeys `OUTBOUND_MODE`; `clientEmailGate` is the one place this is checked. New client sends go through `sendEmail` (or apply `clientEmailGate` themselves) and need an `OUTBOUND_MODE=off` refusal test; `findBlockedRecipients` keeps one agency's client out of another's mail. WhatsApp is unchanged (`group-policy.ts` READ_ONLY/FULL). Agency users are not clients and get team email from the grey sender. **Nothing agency-facing shows "Magnet" or "MagnetOS"** (Task 3 adds a test).
4. **Roles and tenant isolation:** agency staff have role `AGENCY` (`User.agencyId`, `agencyRole` OWNER/STAFF; Task 4). `auth()` returns `null` for them and for CLIENT users (end clients are view-only), and for a team member who is switched off or deleted (it reads the user row on every request; `.claude/rules/server-actions.md`); portal code uses `portalAuth()` (an agency user, or the team viewer: an ADMIN / MANAGER / MEMBER who picked that agency in the switcher, writes only for ADMIN / MANAGER via `requirePortalWrite()`), the client's `/my-report` and `/client-login` use `clientAuth()` (never an action or `/api` route), and `src/proxy.ts` fences them into `/portal`, `/start/*` and sign-in. **Portal code reaches the database only through `tenantDb(agencyId)`** (`src/lib/tenant/`, Task 5), never `@/lib/prisma` (lint ban) or raw SQL. Every new Prisma model goes in `TENANT_MODELS` or `PLATFORM_ONLY_MODELS`. File routes check the agency owns the file; cache keys read by portal code include `agencyId`. For the team the switcher picks which agency's portal they work in (an access decision inside `/portal`, still through `tenantDb`); on company pages it only scopes the view. It never widens what an agency user can reach.
5. **Per-agency feature?** Give it a feature key (`tool:<name>` in `TOOL_FEATURES`, or `automation:<key>`), enforce it server-side with `featureClientWhere` / `clientHasFeature` / `featureBlockFor` in actions, schedulers, Run now, REST and MCP (not just by hiding UI), and decide whether new agencies get it by default.
6. **Data and analytics:** no client's data or ids go to or come from the magnet DB (it isn't used at all). Every client's analytics lives in the platform database's `analytics_*` schemas, tagged by client and source, read through the tenant-safe `analytics_api` views.
7. **Agents and intake:** AI Agents and access keys stay platform-team only; the exception is agency agents (`/api/agent-mcp`, run-token scoped to one agency, spec §6.7). Creating a client always needs an explicit `agencyId`; the start form (`/start/[agencyToken]`, `.claude/rules/start-form.md`) takes it from the token, never the form body.
8. **Tests:** test with at least two agencies (one may be Magnet, which is a regular agency): the agency's own login / the grey account / refuses / sends nothing and a cross-agency test (agency B can't read agency A's record by id). New sends get an `OUTBOUND_MODE=off` refusal test.

### Branches
- `main`: production (Railway deploys it) / PR target.
- `staging`: CI gate (not a deploy). Feature branches merge here first (fast-forward when possible), then PR `staging` → `main`.

### Commits
- Lowercase prefixes: `feat:`, `feat(scope):`, `fix:`, `design:`, `refine:`, `chore:`, `docs:`. Match the recent log when in doubt.
- Keep messages short; explain *why* in the body when helpful.
- Include the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` when Claude is paired.
- **Never commit unless explicitly asked.** Stage specific files (`git add path/to/file`), not `git add .`.

### Pushing
- Local merges to `staging` are fine without confirmation. **Never push to `origin/staging` or `origin/main` without explicit user approval.**
- Never force-push without explicit instruction.
- **Never push to `upstream`** (live MagnetOS). Fixes for MagnetOS are made in `mm-tracker` and merged in here.

### Verification
- UI changes: check the page in a browser (`npm run dev` → localhost:3000) in **both** light and dark modes before reporting done.
- Types: `npx tsc --noEmit`. Lint: `npm run lint`.
