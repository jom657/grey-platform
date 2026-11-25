# CLAUDE.md

Guidance for Claude Code in this repository. Kept short on purpose: feature detail lives in path-scoped rules under `.claude/rules/` that load when you touch that feature's files. **Before planning or changing a feature, read its rules file from the index below** (planning chats may not have opened its files yet).

## Project

**MagnetOS**: the project operating system for Magnet Marketing (and white-label agencies). Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + PostgreSQL, NextAuth 5 (credentials, JWT; roles ADMIN / MANAGER / MEMBER / CLIENT), Zustand, React Hook Form + Zod, shadcn/ui + Tailwind 4, @dnd-kit, BullMQ + Redis, node-cron.

Main areas: Kanban project management (subprojects, tasks, comments, attachments), WhatsApp group integration, team chat, email notifications + digests, AI Agents (`/agents`), Analytics (`/analytics`, read-only "magnet" Postgres), Automations run on the Claude Code sidecar (Blog & Social, Photos, SEO Autopilot, Monthly highlights), Tools (Content, Photos, SEO Fixes, Video editor, LSA, GBP, Vault, SEO Utils), External API + MCP server, white-label agencies.

## Commands

```bash
npm run dev          # dev server (localhost:3000)
npm run build        # production build
npm run lint         # ESLint
npx tsc --noEmit     # type check
npm test             # Jest
npm run db:seed      # seed demo data
```

## Architecture

- Pages (Server Components) → Server Actions (`src/actions/`) → Prisma → PostgreSQL on a self-managed VPS (`145.79.0.25`). **The same database serves dev and prod.**
- All mutations go through `src/actions/`. Actions check auth with `auth()`, `requireAdminOrManager()` or `requireProjectMembership(projectId)`, validate input, then `revalidatePath()`.
- REST routes and MCP tools that write share one helper in `src/lib/` (never two copies of the write logic).
- Background work: BullMQ workers booted from `instrumentation.ts`, with an inline fallback when Redis is down. Cron jobs live in `src/lib/scheduler.ts`. **Single Railway instance**: schedulers, in-memory broadcasters and rate limits assume one replica.
- Deployed on **Railway** (Docker). `vercel.json` crons do not run.
- Directory map and key components: `docs/architecture.md`. Env vars: `docs/environment-variables.md`. API docs: `MM-Task-Tracker.md`, `docs/API-REFERENCE.md`, `docs/MCP-REFERENCE.md`. Specs and plans: `docs/superpowers/`.

## Gotchas that apply everywhere

- **Shared prod database.** Migrations hit production. Never write `migration.sql` with PowerShell `Set-Content` (the BOM breaks it, P3018); use the Write tool on a new file. Shadow DB for `prisma migrate dev`: `mm_shadow` on the same VPS. pgvector lives in the `extensions` schema.
- Prisma client is generated into `src/generated/prisma/`.
- **Credentials are never returned.** Client passwords live in `ProjectOverview.sectionData` credential rows and in Vaultwarden. Every read path runs through the redact helpers in `src/lib/vault/redact.ts`; never add one that returns raw `sectionData`.
- **White-label clients never use our logins** and hear nothing automatic from us. See the checklist under Dev Workflow and `.claude/rules/white-label.md`.
- **Claude Code sidecar** (`CLAUDE_SIDECAR_URL`) runs `claude -p` on the agency's Max subscription. **Every LLM text call in Automations and Tools, existing and future, goes through it** (`runSidecarPrompt`, a short label as `skillName`, the full prompt), client-facing outputs included (GBP replies and posts, LSA replies). Never the Anthropic API key, OpenRouter or OpenAI chat there, and no API fallback: on failure use the feature's safe fallback (template, or throw and keep it queued). Embeddings, transcription and image generation keep their providers. The AI Agents module (agent chat, memory, client updates, WhatsApp task agent) still uses the provider layer and stays team-facing.
- Voyage embeddings are called via REST `fetch`, not the `voyageai` SDK (its ESM build crashes Node).
- The magnet analytics DB is read-only, except `src/lib/magnet/clients-admin.ts` via `magnetExecute`.
- "Active client" = `ClientAccount.status` ACTIVE (not cancelled); analytics features also need `magnetClientId`.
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
| Analytics module, project Analytics tab, Monthly highlights, GBP performance, SEO Utils map grids | `.claude/rules/analytics.md` |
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

When you add a feature, add its section to a rules file with `paths:` frontmatter (or a new file) and one row here. Keep each rules file under 40,000 characters (past that, Claude only gets the start of it).

## Conventions

- Path alias `@/*` → `src/*`.
- Components: PascalCase filenames. Functions/variables: camelCase. Other files: kebab-case.
- UI must work in **both light and dark mode**. Use semantic tokens (`bg-card`, `text-foreground`, `border-border`), never hardcoded hex or `rgba(255,255,255,X)`. Read `docs/ui-patterns.md` before new UI.
- `<main className="app-canvas ...">` is the only scroll container; don't add `overflow-auto` to page wrappers. Atmosphere is painted on `body::before/::after`, never on `<main>`.

## Dev Workflow

### Reuse before building
Before designing or planning any new feature, skill, prompt or integration, **search GitHub (and the web) for open-source projects and Claude Code skills that already do it**. Check our own skills too (`.claude/skills/` here and in the `claude-sidecar` repo). Compare the options (fit for local-service SEO clients, license, stars and activity, how much would need trimming) against building it ourselves, and say which you recommend and why. Prefer adapting a proven project or skill: vendor a pinned snapshot, keep its LICENSE/NOTICE + attribution, and trim it to our use. Write from scratch only when nothing suitable exists or adapting would cost more than building.

### Design every feature for white-label agencies too
MagnetOS serves Magnet Marketing **and** white-label agencies (see `.claude/rules/white-label.md`). When designing or planning any new feature, automation, tool, integration or client-facing surface, decide up front how it works for a white-label agency's clients, not only for Magnet's. Put the answers in the spec/plan under a **"White label"** heading (or say in one line why the feature doesn't apply), and raise anything unclear with the user before building:

1. **Whose accounts?** House clients use our env vars / `WhatsappConnection`; a white-label client uses only its agency's `AgencyConnection` (`getAgencyForClient` / `getAgencyForProject`). Missing or broken → fail with `AgencyConnectionError`. **Never fall back to our logins.** If the agency needs a new login type, plan its connect flow on the agency page.
2. **Does it reach the client?** White-label clients hear nothing automatic from us (CallRail leads are the only exception). Any email, WhatsApp, portal access, report or reply path must go through the existing guards (`sendEmail` white-label drop, `group-policy.ts`, portal-access helpers) or add its own refusal, and never shows the Magnet name or branding.
3. **Is it a per-agency feature?** If agencies should be able to have it or not, give it a feature key (`tool:<name>` in `TOOL_FEATURES`, or `automation:<key>`), enforce it server-side with `featureClientWhere` / `clientHasFeature` / `featureBlockFor` in actions, schedulers, Run now, REST and MCP tools (not just by hiding UI), and decide whether new agencies get it by default.
4. **Data and analytics:** white-label platform ids are not sent to the magnet DB (except GBP ids under the agency's own `gbp_login`). Don't read or write magnet data for a white-label client with our credentials.
5. **What the team sees:** lists and dashboards follow the agency switcher (`getAgencyScope` + `clientScopeWhere` / `projectScopeWhere`) for display only; company-only pages show `CompanyOnlyPage` on a white-label view. The switcher is never access control.
6. **Agents:** MCP tools and REST routes that act on a client check the agency the same way the UI does; creating clients always needs an explicit `agencyId`.
7. **Tests:** add at least one test with a white-label client (refused / uses the agency's login / sends nothing) next to the house-client test.

### Branches
- `main`: production / PR target.
- `staging`: pre-production gate. Feature branches merge here first (fast-forward when possible).

### Commits
- Lowercase prefixes: `feat:`, `feat(scope):`, `fix:`, `design:`, `refine:`, `chore:`, `docs:`. Match the recent log when in doubt.
- Keep messages short; explain *why* in the body when helpful.
- Include the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` when Claude is paired.
- **Never commit unless explicitly asked.** Stage specific files (`git add path/to/file`), not `git add .`.

### Pushing
- Local merges to `staging` are fine without confirmation. **Never push to `origin/staging` or `origin/main` without explicit user approval.**
- Never force-push without explicit instruction.

### Verification
- UI changes: check the page in a browser (`npm run dev` → localhost:3000) in **both** light and dark modes before reporting done.
- Types: `npx tsc --noEmit`. Lint: `npm run lint`.
