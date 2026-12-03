# Grey-label platform: Phase 0 + Phase 1 Implementation Plan

> **Superseded on data (Jom, 2026-12-01):** no task may copy, restore or read MagnetOS's database or the magnet analytics DB; staging is seeded fresh and Magnet Marketing is onboarded fresh. See CLAUDE.md.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let waiting agencies start this week on today's MagnetOS (Phase 0), and build the grey-label platform foundation on staging (Phase 1): its own repo, databases and safe mode, neutral branding, agency users fenced out of the team app, a tenant-scoped data layer, the grey Google account and sender, and the public intake form.

**Architecture:** Phase 0 is configuration in live MagnetOS plus a GHL form calling the existing REST API. Phase 1 happens in a new repo (`grey-platform`, a full copy of `mm-tracker` with `upstream` = MagnetOS) against new `platform_*` databases with all outbound sending off. Agency users get a role whose session is invisible to every existing `auth()` call. Portal code may only reach the database through `tenantDb(agencyId)`. Google work for agency clients resolves: the agency's own connection → the platform grey account → fail, never Magnet's env login.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + Postgres, NextAuth 5 (JWT), Jest, BullMQ, Gmail/Drive/GBP APIs.

**Spec:** `docs/superpowers/specs/2026-11-28-grey-label-platform-design.md`

## Global Constraints

- Phase 1 code lives in `D:\Magnet Marketing\magnetos\grey-platform` (new repo). It must never connect to the MagnetOS database; only databases whose name starts with `platform_`.
- Write every `migration.sql` with the Write tool as a new file. Never PowerShell `Set-Content` (BOM → P3018).
- `OUTBOUND_MODE` = `off` | `test` | `live`, default `off`. Nothing in Phase 1 runs with `live`.
- Agency clients' Google work: agency's own connection → platform grey account → fail. Magnet's env Google/Gmail only for clients of the HOUSE agency (`agency_magnet`).
- White-label end clients receive nothing automatic. Existing guards (`sendEmail` white-label drop, `group-policy.ts`, portal-access helpers) stay.
- No "MagnetOS" / "Magnet Marketing" in anything rendered to agencies or their clients; platform name comes from `PLATFORM_NAME`.
- Credentials are never returned: reads of `sectionData` go through `src/lib/vault/redact.ts`.
- Every LLM text call in Automations/Tools stays on the sidecar (`runSidecarPrompt`).
- UI works in light and dark mode with semantic tokens (`docs/ui-patterns.md`).
- Commits: lowercase prefixes (`feat:`, `fix:`, `chore:`, `docs:`), stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push to `origin/main` or `origin/staging` without the user's approval.

## Review Focus

1. An agency user calling an existing server action directly (crafted `Next-Action` POST from a portal page) must be treated as signed out. Pinned in Task 4.
2. An intake submission that sends a different `agencyId` in its body than its token's agency must land under the token's agency. Pinned in Task 8.
3. The same business submitted by two agencies must not merge, must not tell the second agency anything, and must be flagged for the team. Pinned in Task 8.
4. The platform Google grant being revoked mid-run must stop GBP work for agencies on it, never fall back to Magnet's env login. Pinned in Task 6.
5. With Redis down, workers run inline; safe mode must still block, so the guard sits at the send layer, not at worker start. Pinned in Task 2.

**Spec deviation (decided here):** no denormalised `Project.agencyId`. `tenantDb` filters through `clientAccount: { agencyId }` relations instead. A copied column can go stale when `setClientAgency` moves a client, and a stale tenant column is a leak; relation filters are fast enough at our size.

---

## Phase 0 (live MagnetOS, `mm-tracker`, no app code)

### Task 0: Phase 0 runbook and dry run

**Files:**
- Create: `docs/superpowers/runbooks/2026-11-28-white-label-phase-0.md`

- [ ] **Step 1: Write the runbook** with these sections, each a checklist:
  1. *Create the agency:* `/admin/agencies` → New agency (WHITE_LABEL), brand name, features = the package's `tool:*` / `automation:*` keys.
  2. *Google:* on the agency page, Connect Google (GBP) signed in as `info@team.marketing`, or Get sign-in link and open it signed in as that account. Confirm the card shows CONNECTED.
  3. *API key for GHL:* one `AgentAccessKey` labelled `ghl-intake` (Settings → API keys), stored only in GHL.
  4. *GHL form per agency:* fields = business name, contact name, contact email, website, phone, address, service area, packages. Workflow → Webhook 1: `POST {APP_URL}/api/ext/projects` with JSON `{ "name", "ownerId": "<team owner user id>", "clientEmail", "contactName", "services", "agencyId": "<that agency's id, typed into the workflow>" }`. Webhook 2: `PATCH {APP_URL}/api/ext/projects/{projectId}/forms` with the remaining answers keyed by catalog field keys (read them once with `GET /api/ext/projects/{id}/forms`). `agencyId` is never a form or URL field.
  5. *After each submission:* team opens the new project, checks the client is under the right agency, starts work.
  6. *Email:* agency-facing mail sent by hand from `info@team.marketing`.
- [ ] **Step 2: Dry run** with a throwaway agency `Test Agency (delete me)`: submit the GHL form once. Expected: one new project whose client shows that agency on the Clients page; no CLIENT user created; no email to the contact address (check the app logs for `[email] dropped`). Then delete the test client and agency.
- [ ] **Step 3: Commit**
```bash
git add docs/superpowers/runbooks/2026-11-28-white-label-phase-0.md
git commit -m "docs: white-label phase 0 runbook"
```

---

## Phase 1 (new repo `grey-platform`)

### Task 1: Repo, databases, environment, database guard

**Files:**
- Modify: `src/lib/prisma.ts`
- Modify: `.env.example`, `docs/environment-variables.md`
- Test: `src/lib/__tests__/prisma-guard.test.ts`

**Interfaces:**
- Produces: `assertPlatformDatabase(url: string | undefined): void` exported from `src/lib/prisma.ts`; throws `Error("Refusing to start: DATABASE_URL must point at a platform_* database")`.

- [ ] **Step 1: Ops.** Create GitHub repo `jom657/grey-platform` (private, empty). Clone `mm-tracker` into `D:\Magnet Marketing\magnetos\grey-platform`; `git remote rename origin upstream`; add the new repo as `origin`; push `main` and `staging`. On the VPS: `pg_dump` MagnetOS prod to a dated file; create databases `platform_staging` and `platform_shadow` (with the `extensions` schema + pgvector, as MagnetOS has); restore the dump into `platform_staging`. On Railway: create service `platform-staging` from the new repo's `staging` branch with its own Redis, env copied from MagnetOS except `DATABASE_URL` (→ `platform_staging`), `OUTBOUND_MODE=off`, and no inbound webhook URLs changed anywhere (WhatsApp, CallRail, Stripe, Google keep pointing at MagnetOS).
- [ ] **Step 2: Write the failing test** `prisma-guard.test.ts`: `assertPlatformDatabase("postgresql://u:p@145.79.0.25:5432/platform_staging")` does not throw; `.../magnet_tracker` throws the exact message; `undefined` throws; a query string (`/platform_staging?schema=public`) does not throw.
- [ ] **Step 3: Run** `npx jest src/lib/__tests__/prisma-guard.test.ts`. Expected: FAIL (function not defined).
- [ ] **Step 4: Implement** `assertPlatformDatabase` (parse with `new URL`, database = pathname without `/`) and call it in `src/lib/prisma.ts` before constructing the client, skipped when `NODE_ENV === "test"`.
- [ ] **Step 5: Run** the test. Expected: PASS.
- [ ] **Step 6: Env.** Add to `.env.example` and `docs/environment-variables.md`: `OUTBOUND_MODE=off`, `OUTBOUND_TEST_ALLOWLIST=`, `PLATFORM_NAME=`, `PLATFORM_URL=`, `PLATFORM_LOGO_LIGHT_URL=`, `PLATFORM_LOGO_DARK_URL=`, `PLATFORM_SUPPORT_EMAIL=`, `PLATFORM_GOOGLE_CLIENT_ID=`, `PLATFORM_GOOGLE_CLIENT_SECRET=`, `PLATFORM_DRIVE_ROOT_ID=`, `HOUSE_SENDER_NAME=Magnet Marketing`. Local `.env`: `DATABASE_URL` → `platform_staging`, shadow → `platform_shadow`.
- [ ] **Step 7: Verify** `npx prisma migrate status` reports the schema up to date against `platform_staging`, and `npm run dev` boots (scheduler stays off in dev).
- [ ] **Step 8: Commit** `chore: platform database guard and env`.

### Task 2: Safe mode at the send layer

**Files:**
- Create: `src/lib/platform/outbound.ts`
- Modify: `src/instrumentation.ts`, `src/lib/gmail.ts` (`sendEmailViaGmail`), `src/lib/whatsapp/provider/whapi.ts` and `baileys.ts` (`sendTextToGroup`), `src/lib/gbp/api.ts` (`replyToReview`, `deleteReply`, `createLocalPost`, `deleteLocalPost`, `uploadMedia`), `src/lib/blog/publish.ts` (`publishBlogTargets`), `src/lib/photos/publish.ts` (`publishPhotoCandidate`), `src/lib/meta/instagram.ts` (`publishIgContainer`), `src/lib/meta/reels.ts` (`publishFacebookReel`), `src/lib/crm/conversations.ts` (`sendMessage`), `src/lib/callrail/message.ts` (the send function), `src/lib/notifications/discord.ts` (`notifyDiscord`), plus the LSA reply send and the SEO-fix/WordPress push functions found in Step 1
- Test: `src/lib/platform/__tests__/outbound.test.ts`

**Interfaces:**
- Produces: `type OutboundMode = "off" | "test" | "live"`; `getOutboundMode(): OutboundMode` (unset/unknown → `"off"`); `class OutboundBlockedError extends Error { channel: OutboundChannel }`; `type OutboundChannel = "email" | "whatsapp" | "gbp" | "lsa" | "social" | "wordpress" | "crm" | "callrail" | "discord" | "youtube"`; `assertOutboundAllowed(channel: OutboundChannel, target: string): void` (`off` → throw; `test` → throw unless `target` lower-cased is in `OUTBOUND_TEST_ALLOWLIST`; `live` → allow); `shouldStartBackgroundJobs(): boolean` (`false` only in `off`).

- [ ] **Step 1: Inventory.** Grep `src/lib` for external writes (`method: "POST"`, `method: "PATCH"`, `method: "PUT"`, `method: "DELETE"`, `messages.send`, `.insert(`, `.upload(`) and list each function that writes to a third party in a comment block at the top of `outbound.test.ts`. Every listed function gets a guard; reads (GETs, token refreshes) don't.
- [ ] **Step 2: Write the failing tests:** `getOutboundMode()` returns `"off"` when unset and for `"LIVE "`-style junk except exact `live`/`test`; `assertOutboundAllowed("email","a@b.com")` throws `OutboundBlockedError` in `off`; in `test` it passes for an allowlisted address and throws otherwise; one test per guarded function: with mode `off` and the network layer mocked (`global.fetch` / `googleapis` mock), calling it rejects with `OutboundBlockedError` and the mock is not called. Include `sendEmailViaGmail` called directly (Review Focus 5).
- [ ] **Step 3: Run** `npx jest src/lib/platform/__tests__/outbound.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `outbound.ts`; add `assertOutboundAllowed(channel, target)` as the first line of each guarded function (target = recipient email, group id, location name, page id, contact id, or `"discord"`). In `instrumentation.ts`, wrap the scheduler start and every worker start in `if (shouldStartBackgroundJobs())`.
- [ ] **Step 5: Run** the test file, then `npm test`. Expected: PASS, no regressions (existing tests set `OUTBOUND_MODE=live` via `jest.setup` if they exercise sends; add that to the Jest setup file).
- [ ] **Step 6: Commit** `feat(platform): outbound safe mode`.

### Task 3: Neutral platform branding

**Files:**
- Create: `src/lib/platform/brand.ts`
- Modify: `src/app/layout.tsx`, `src/app/(auth)/layout.tsx`, `src/app/page.tsx`, `src/lib/gmail.ts` (display name), email templates under `src/lib/email-templates/` and `src/components/emails`, email preview routes (`src/app/api/task-emails`, `src/app/api/email-templates`, `src/app/api/agents/client-updates`), `src/components/admin/api-docs-content.tsx`, and every other file the test flags
- Test: `src/lib/platform/__tests__/no-magnet-strings.test.ts`, `src/lib/platform/__tests__/brand.test.ts`

**Interfaces:**
- Produces: `getPlatformBrand(): { name: string; url: string; logoLightUrl: string | null; logoDarkUrl: string | null; supportEmail: string | null }` (`name` falls back to `"Client Portal"` when `PLATFORM_NAME` is unset); `brandForAgency(agency: { brandName: string; logoUrl: string | null } | null): { name: string; logoUrl: string | null }` (agency brand when set, else platform brand).

- [ ] **Step 1: Write the failing tests.** `brand.test.ts`: env set → values returned; unset → `"Client Portal"`; `brandForAgency(null)` → platform; `brandForAgency({brandName:"Acme SEO",logoUrl:null})` → `{name:"Acme SEO", logoUrl:null}`. `no-magnet-strings.test.ts`: walk every `.ts`/`.tsx` under `src` (skip `__tests__`, `src/generated`) with the TypeScript compiler API (`ts.createSourceFile`), collect string literals, template literal text and JSX text, and fail listing `file:line` for any matching `/MagnetOS|Magnet Marketing/`. Allowlist (exact files): the HOUSE agency seed/constants that store Magnet's own agency name, and `src/lib/platform/brand.ts`'s `HOUSE_SENDER_NAME` default.
- [ ] **Step 2: Run** both. Expected: brand FAIL (missing module); no-magnet FAIL listing ~hundreds of hits.
- [ ] **Step 3: Implement** `brand.ts` and replace each flagged literal with `getPlatformBrand().name` (server) or a prop passed from a server component (client components). Logos: `<img>` with `logoLightUrl` / `logoDarkUrl` switched by theme; fall back to text name. Remove `public/logo_*.png` references.
- [ ] **Step 4: Run** both tests, `npx tsc --noEmit`, `npm run lint`. Expected: PASS, clean.
- [ ] **Step 5: Verify** on `npm run dev`: login page, dashboard shell and one email preview show `PLATFORM_NAME` in light and dark mode.
- [ ] **Step 6: Commit** `feat(platform): neutral branding`.

### Task 4: Agency users and the auth fence

**Files:**
- Modify: `prisma/schema.prisma` (enum `Role` + `AGENCY`; new enum `AgencyUserRole { OWNER STAFF }`; `User.agencyId String?`, `User.agencyRole AgencyUserRole?`, relation to `Agency` + back-relation `Agency.users`)
- Create: `prisma/migrations/<timestamp>_agency_users/migration.sql` (Write tool)
- Modify: `src/lib/auth.ts`
- Create: `src/proxy.ts`, `src/lib/platform/agency-routes.ts`, `src/app/(portal)/portal/layout.tsx`, `src/app/(portal)/portal/page.tsx`
- Test: `src/lib/__tests__/auth-agency.test.ts`, `src/lib/platform/__tests__/agency-routes.test.ts`

**Interfaces:**
- Produces: `auth()` (same name and return type as today) returns `null` when the session role is `AGENCY`; `baseAuth` = NextAuth's original export, used only by `src/proxy.ts` and `agencyAuth`; `agencyAuth(): Promise<{ userId: string; agencyId: string; agencyRole: "OWNER" | "STAFF" } | null>` (re-reads the user; `null` unless role `AGENCY`, `isActive`, and `agencyId` set); `agencyRouteDecision(pathname: string): "allow" | "redirect" | "forbid"` (allow `/portal` and below, `/api/auth/*`, `/login`, `/start/*`, `/_next/*`, static files; `redirect` → `/portal` for other pages; `forbid` → 403 for other `/api/*`).

- [ ] **Step 1: Write the failing tests.** `auth-agency.test.ts` (mock `next-auth` and `@/lib/prisma`): a session with role `AGENCY` → `auth()` resolves `null`; role `MEMBER` → session unchanged; `agencyAuth()` → `null` for an inactive agency user, for a user with `agencyId: null`, and for a MEMBER; returns `{ userId, agencyId, agencyRole }` for an active agency user. Review Focus 1: call an existing guarded action (`getMyTasks` from `src/actions/tasks.ts` or the nearest `auth()`-guarded read) with the mocked AGENCY session and assert it returns its unauthenticated result / throws, without touching the mocked Prisma read. `agency-routes.test.ts`: `/portal` allow, `/portal/clients/1` allow, `/start/abc` allow, `/api/auth/session` allow, `/dashboard` redirect, `/projects/x` redirect, `/api/ext/projects` forbid, `/api/files/a.png` forbid.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/auth-agency.test.ts src/lib/platform/__tests__/agency-routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Schema + migration.** Edit the schema, generate SQL with `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script`, save it via the Write tool as the new `migration.sql`, apply with `npx prisma migrate dev` (platform_staging only), `npx prisma generate`.
- [ ] **Step 4: Implement** in `auth.ts`: add `agencyId`/`agencyRole` to the credentials `authorize` return and the `jwt` token; export `baseAuth`, the wrapped `auth`, and `agencyAuth`. `src/proxy.ts`: `export default baseAuth((req) => …)` that, for role `AGENCY`, applies `agencyRouteDecision(req.nextUrl.pathname)`; matcher excludes `_next/static`, `_next/image`, `favicon.ico`. Portal layout calls `agencyAuth()` (null → redirect `/login`) and renders `brandForAgency(agency)`; page shows "Your client portal is being set up."
- [ ] **Step 5: Run** the tests, `npm test`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Verify** on `npm run dev` with a seeded agency user (Task 5 seed): login lands on `/portal`; typing `/dashboard` redirects to `/portal`; `fetch('/api/ext/projects')` from the console returns 403; a team login is unchanged.
- [ ] **Step 7: Commit** `feat(platform): agency users and auth fence`.

### Task 5: Tenant data layer, canary seed, model coverage

**Files:**
- Create: `src/lib/tenant/model-paths.ts`, `src/lib/tenant/scope.ts`, `src/lib/tenant/db.ts`, `prisma/seed-canary.ts`
- Modify: `eslint.config.*` (restricted import), `package.json` (scripts `db:seed:canary`, `test:tenant`)
- Test: `src/lib/tenant/__tests__/model-paths.test.ts`, `src/lib/tenant/__tests__/scope.test.ts`, `src/lib/tenant/__tests__/tenant-db.integration.test.ts`

**Interfaces:**
- Produces: `type TenantPath = "agency" | "client" | "project"`; `TENANT_MODELS: Record<string, TenantPath>` (`ClientAccount` → `"agency"`; models with `clientAccountId` → `"client"`; models reached through `projectId` → `"project"`); `PLATFORM_ONLY_MODELS: readonly string[]` (User, Department, Agent, Skill, ApiKey, SystemSettings, Template models, etc.); `tenantWhere(model: string, agencyId: string): Record<string, unknown>` (`agency` → `{ agencyId }`, `client` → `{ clientAccount: { agencyId } }`, `project` → `{ project: { clientAccount: { agencyId } } }`; throws `TenantModelError` for platform-only/unknown models); `scopeArgs(model, operation, args, agencyId)` (AND-merges `tenantWhere` into `where` for find*/update*/delete*/count/aggregate/groupBy/upsert); `tenantDb(agencyId: string)` = `prisma.$extends(...)` whose `create`/`createMany`/upsert-create first checks the referenced `clientAccountId`/`projectId` belongs to `agencyId` (else `TenantModelError`), and whose `$queryRaw`, `$executeRaw`, `$queryRawUnsafe`, `$executeRawUnsafe` throw.

- [ ] **Step 1: Write the failing tests.** `model-paths.test.ts`: parse `prisma/schema.prisma` for `^model (\w+)`; every model is in exactly one of `TENANT_MODELS` / `PLATFORM_ONLY_MODELS` (this is the spec's "new model without a tenant path fails the build" check). `scope.test.ts`: `scopeArgs("Task","findMany",{ where:{ id:"t1" } },"A")` → `{ where:{ AND:[{ id:"t1" },{ project:{ clientAccount:{ agencyId:"A" } } }] } }`; `findUnique` likewise; `tenantWhere("User","A")` throws; `scopeArgs` on `ClientAccount.updateMany` adds `{ agencyId:"A" }`. `tenant-db.integration.test.ts` (runs only when `TENANT_TEST_DATABASE_URL` is set; skip otherwise): after `db:seed:canary`, `tenantDb(canaryB).task.findMany()` contains no title with `CANARY_A_`; `tenantDb(canaryB).task.findUnique({ where:{ id: <a canary A task id> } })` → `null`; `tenantDb(canaryB).task.update` on A's task throws/affects 0; `tenantDb(canaryB).comment.create({ data:{ taskId:<A's task> … } })` throws `TenantModelError`; `tenantDb(canaryB).$queryRaw` throws.
- [ ] **Step 2: Seed.** `prisma/seed-canary.ts`: agencies `Canary A` / `Canary B` (WHITE_LABEL), each with 2 clients, 1 project, 1 subproject, 3 tasks, 1 comment, onboarding answers and a credential row, every text containing `CANARY_A_<random>` / `CANARY_B_<random>`; plus one OWNER agency user per agency (`canary-a-owner@example.test`, password from `CANARY_PASSWORD` env, written to `.env.example` as a placeholder only). Idempotent by agency name.
- [ ] **Step 3: Run** `npx jest src/lib/tenant`. Expected: FAIL.
- [ ] **Step 4: Implement** `model-paths.ts`, `scope.ts`, `db.ts`. ESLint: `no-restricted-imports` banning `@/lib/prisma` in `src/app/(portal)/**` and `src/lib/portal/**` with message "Portal code must use tenantDb(agencyId)".
- [ ] **Step 5: Run** `npx jest src/lib/tenant`, then `TENANT_TEST_DATABASE_URL=<platform_staging url> npm run test:tenant`, then `npm run lint`. Expected: PASS; lint error if a test file under `src/lib/portal` imports `@/lib/prisma` (try once, revert).
- [ ] **Step 6: Commit** `feat(platform): tenant data layer and canary seed`.

### Task 6: Platform Google account and the connection resolver

**Files:**
- Modify: `prisma/schema.prisma` (model `PlatformConnection { id, service String @unique, secretsEnc String @db.Text, accountEmail String?, status String @default("CONNECTED"), lastError String?, createdAt, updatedAt }`) + new migration via Write tool
- Create: `src/lib/platform/connections.ts`, `src/lib/platform/google.ts`, `src/app/api/integrations/platform-google/connect/route.ts`, `src/app/api/integrations/platform-google/callback/route.ts`, `src/components/admin/agencies/PlatformAccountCard.tsx`
- Modify: `src/lib/agencies/google.ts` (`getAgencyGoogleToken`), `src/lib/agencies/sign-in-links.ts` (`hasWorkingConnection`), `src/lib/agencies/drive-folders.ts`, `src/lib/google-drive.ts`, `src/lib/clients/sync-magnet.ts` (`pushAgencyGbpIds`), `src/app/(dashboard)/admin/agencies/page.tsx`
- Test: `src/lib/platform/__tests__/google-resolver.test.ts`, `src/lib/platform/__tests__/drive-folders-platform.test.ts`

**Interfaces:**
- Consumes: encryption helpers used by `saveConnection` / `getConnectionSecrets` in `src/lib/agencies/connections.ts`.
- Produces: `class PlatformConnectionError extends Error`; `savePlatformConnection(service: "GOOGLE", secrets: { refreshToken: string }, accountEmail: string): Promise<void>`; `getPlatformConnection(service: "GOOGLE"): Promise<{ refreshToken: string; accountEmail: string | null } | null>` (null unless CONNECTED); `getPlatformGoogleToken(): Promise<string>` (globalThis cache like `agencyGoogleTokens`; `invalid_grant` → status BROKEN + Discord alert + throw `PlatformConnectionError`); `getPlatformGoogleAuth(): Promise<OAuth2Client | null>`; `getPlatformDriveClient(): Promise<drive_v3.Drive | null>`. OAuth scopes requested: `gmail.send`, `drive`, `business.manage`, `webmasters.readonly`, `openid email`; client = `PLATFORM_GOOGLE_CLIENT_ID/SECRET`; ADMIN only.

- [ ] **Step 1: Write the failing tests.** `google-resolver.test.ts` (mock prisma, fetch): agency with tool:gbp and a CONNECTED own `GOOGLE_GBP` row → own token used, platform not called; agency with tool:gbp and **no** own row → platform token returned; own row BROKEN → throws `AgencyConnectionError` (no platform fallback); service `GOOGLE_ADS` with no own row → throws (no fallback); feature off → throws before any token call; platform BROKEN and no own row → throws `PlatformConnectionError` and `getGoogleOAuthClient` (env) is never called (Review Focus 4); `hasWorkingConnection(agencyId,"GOOGLE_GBP")` true when only the platform account is connected. `drive-folders-platform.test.ts`: `ensureClientDriveFolder` for a WHITE_LABEL client uses `getPlatformDriveClient` under `PLATFORM_DRIVE_ROOT_ID`; with no platform connection it returns `null` and never calls `getDriveClient` (env); a HOUSE client keeps today's behaviour.
- [ ] **Step 2: Run** `npx jest src/lib/platform/__tests__/google-resolver.test.ts src/lib/platform/__tests__/drive-folders-platform.test.ts`. Expected: FAIL.
- [ ] **Step 3: Schema + migration** (Write tool), `npx prisma migrate dev`, `npx prisma generate`.
- [ ] **Step 4: Implement** the platform modules; in `getAgencyGoogleToken`, after the feature check, if `service === "GOOGLE_GBP"` and the agency has no `AgencyConnection` row for it, return `getPlatformGoogleToken()`. `pushAgencyGbpIds` runs only for agencies with their own `GOOGLE_GBP` row (agencies on the platform account get no magnet analytics). Connect/callback routes follow `src/app/api/integrations/google/connect` + `oauth/callback` (signed state, ADMIN check). `PlatformAccountCard` on `/admin/agencies`: shows account email + status, Connect / Reconnect / Disconnect.
- [ ] **Step 5: Run** the tests, `npm test`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Verify** on staging: connect `info@team.marketing`; card shows CONNECTED with that email; a Canary agency with tool:gbp and no own login lists locations from the platform account in Tools → GBP. Check the card in light and dark mode.
- [ ] **Step 7: Commit** `feat(platform): grey google account and connection resolver`.

### Task 7: Email sender selection

**Files:**
- Modify: `src/lib/gmail.ts` (`sendEmailViaGmail` takes an optional sender), `src/lib/email.ts` (`sendEmail` picks it)
- Create: `src/lib/platform/sender.ts`
- Test: `src/lib/platform/__tests__/sender.test.ts`

**Interfaces:**
- Consumes: `getPlatformGoogleAuth()`, `getPlatformConnection("GOOGLE")` (Task 6), `getPlatformBrand()` (Task 3), `assertOutboundAllowed` (Task 2).
- Produces: `type GmailSender = { auth: OAuth2Client; fromEmail: string; fromName: string }`; `houseSender(): GmailSender | null` (env `GMAIL_*`, name `HOUSE_SENDER_NAME`); `platformSender(): Promise<GmailSender | null>` (grey account, name `getPlatformBrand().name`); `pickSenderKind(recipients: string[]): Promise<"house" | "platform">` (`"house"` iff any recipient equals a `ClientAccount.contactEmail` of a HOUSE-agency client or the email of a CLIENT user on a HOUSE-agency project; otherwise `"platform"`); `sendEmailViaGmail(opts & { sender?: GmailSender })`.

- [ ] **Step 1: Write the failing tests:** team-only recipients → `"platform"`; a Magnet client contact → `"house"`; an agency user's email → `"platform"`; `sendEmail` to team with the platform account not connected → `{ success:false, error:"Platform sender not connected" }` and the env Gmail client is not used; `sendEmail` to a Magnet client uses `houseSender`; white-label client addresses are still dropped first (existing behaviour kept).
- [ ] **Step 2: Run** `npx jest src/lib/platform/__tests__/sender.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `sender.ts`; in `sendEmail`, after the white-label drop, `pickSenderKind` → `houseSender()` / `await platformSender()`; null → return the error above without sending. Update the display name in `.claude/rules/email.md` to describe the two senders.
- [ ] **Step 4: Run** the test file and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(platform): house vs platform email sender`.

### Task 8: Public intake form and team review queue

**Files:**
- Modify: `prisma/schema.prisma` (`Agency.intakeOfferings String[] @default([])`; model `AgencyIntakeLink { id, agencyId String @unique, tokenHash String @unique, createdAt, rotatedAt DateTime? }`; enum `IntakeStatus { PENDING APPROVED REJECTED }`; model `IntakeSubmission { id, agencyId, status IntakeStatus @default(PENDING), businessName, contactName String?, contactEmail String?, services Json, answers Json, duplicateOfOtherAgency Boolean @default(false), projectId String?, reviewedById String?, reviewedAt DateTime?, rejectReason String?, createdAt; @@index([agencyId, status]) }`) + migration via Write tool
- Create: `src/lib/intake/links.ts`, `src/lib/intake/form.ts`, `src/lib/intake/rate-limit.ts`, `src/actions/intake.ts`, `src/app/start/[token]/page.tsx`, `src/components/intake/IntakeForm.tsx`, `src/components/admin/agencies/IntakeLinkCard.tsx`, `src/components/admin/agencies/IntakeQueueCard.tsx`
- Modify: `src/app/(dashboard)/admin/agencies/[agencyId]/page.tsx` (cards + `intakeOfferings` picker)
- Test: `src/lib/intake/__tests__/links.test.ts`, `src/lib/intake/__tests__/form.test.ts`, `src/actions/__tests__/intake.test.ts`

**Interfaces:**
- Consumes: `provisionProject` from `src/lib/projects/provision.ts` (+ `ProvisionError`), `setProjectFormAnswers` from `src/lib/onboarding/forms.ts`, `queueClientDriveFolder` from `src/lib/agencies/drive-folders.ts`, `loadCatalog` / `resolveStepGroups`, `StepFields` from `src/components/onboarding/StepFields.tsx`, `brandForAgency` (Task 3), `requireAgencyManager` (existing agencies guard).
- Produces: `rotateIntakeLink(agencyId: string): Promise<{ url: string }>` (token = 32 random bytes base64url; stores sha256; URL `${PLATFORM_URL}/start/${token}`; shown once); `findAgencyByIntakeToken(token: string): Promise<{ id: string; brandName: string; logoUrl: string | null; intakeOfferings: string[] } | null>`; `buildIntakeForm(agency): Promise<{ groups: { key: string; label: string; steps: StepDef[] }[]; offerings: { code: string; packageKey: string; label: string }[] }>` (General group + steps of the chosen offerings only, offerings limited to `agency.intakeOfferings` entries `"CODE:packageKey"`); `checkIntakeRateLimit(key: string): Promise<{ ok: boolean }>` (5/hour per token hash, 20/day per IP; Redis with memory fallback, as `src/lib/muse/rate-limit.ts`); actions `submitIntake(token: string, payload: { offerings: string[]; answers: Record<string, unknown>; website2?: string })` → `{ ok: true } | { ok: false; fieldErrors: Record<string,string> } | { ok: false; error: "rate_limited" | "invalid_link" }`, `approveIntake(id: string)` → `{ ok: true; projectId } | { ok: false; duplicate: true } | { ok: false; error: string }`, `rejectIntake(id: string, reason: string)`.

- [ ] **Step 1: Write the failing tests.** `links.test.ts`: rotate returns a URL containing the token; DB stores only the hash; rotating again invalidates the old token; unknown token → null. `form.test.ts`: agency with `intakeOfferings: []` → only the General group; with `["SEO:local"]` → General + that offering's steps; an offering not in the list is ignored even if posted. `intake.test.ts`: valid submit → one PENDING row under the token's agency and `{ ok:true }`; payload containing `agencyId:"other"` → row still under the token's agency (Review Focus 2); `website2` filled → `{ ok:true }` and no row; 6th submit in an hour → `rate_limited`; missing required field → `fieldErrors`; `approveIntake` calls `provisionProject` with `agencyId` = submission's agency, then `setProjectFormAnswers`, then `queueClientDriveFolder`, sets APPROVED + `projectId`; when `provisionProject` throws `ProvisionError` with status 409 → row stays PENDING, `duplicateOfOtherAgency: true`, returns `{ ok:false, duplicate:true }`, and the submitter's earlier response was the same neutral `{ ok:true }` (Review Focus 3); approving for a WHITE_LABEL agency sends no email (mock `sendEmail` not called) and creates no CLIENT user; non-team session → `approveIntake` refused.
- [ ] **Step 2: Run** `npx jest src/lib/intake src/actions/__tests__/intake.test.ts`. Expected: FAIL.
- [ ] **Step 3: Schema + migration** (Write tool), `npx prisma migrate dev`, `npx prisma generate`.
- [ ] **Step 4: Implement** the lib, actions and UI. `/start/[token]` is a public server page (outside `(dashboard)`): invalid token → neutral "This link is no longer active."; valid → header with `brandForAgency(agency)`, offering picker, `StepFields` per step, an access step text "Add {platform account email} as a Manager on your Google Business Profile" with a how-to link, hidden `website2` honeypot, success screen "Thanks, we've got everything we need to get started." No Magnet text. IP from `x-forwarded-for` first value. `approveIntake` owner = the reviewing team user.
- [ ] **Step 5: Run** the tests, `npm test`, `npx tsc --noEmit`, `npm run lint`. Expected: PASS.
- [ ] **Step 6: Verify** on staging (`OUTBOUND_MODE=off`): rotate Canary A's link, submit as a logged-out visitor on mobile width and desktop, light and dark; queue shows the submission; Approve creates the project under Canary A with answers on its Onboarding tab; submit Canary B with the same business name and email as an existing Canary A client → B's visitor sees the normal thanks screen; queue shows the duplicate flag.
- [ ] **Step 7: Commit** `feat(platform): public intake form and review queue`.

### Task 9: Phase 1 sign-off

**Files:**
- Create: `docs/superpowers/plans/2026-11-28-grey-label-phase-1-checklist.md`

- [ ] **Step 1: Write the checklist** (one row per flow, columns: flow, light, dark, tester, date): safe mode blocks each channel; branding on login/shell/emails; agency login fence (pages, APIs, a crafted action call); tenant integration suite green; platform Google connect/reconnect/revoke; sender selection (team mail, Magnet client mail, platform disconnected); intake submit/approve/reject/duplicate/rate limit; `upstream` merge works (`git fetch upstream; git merge upstream/staging` on a scratch branch, then discard).
- [ ] **Step 2: Run** `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and `npm run test:tenant` against `platform_staging`. Expected: all pass.
- [ ] **Step 3: Walk the checklist** on staging and fill every row.
- [ ] **Step 4: Commit** `docs: grey-label phase 1 sign-off checklist`.

---

## Phase 2 (agency portal), added 2026-11-28

### Task P1: Portal clients list and onboarding edit

**Files:**
- Create: `src/lib/portal/clients.ts`, `src/lib/portal/onboarding.ts`, `src/actions/portal.ts`, `src/app/(portal)/portal/clients/[clientId]/page.tsx`, `src/components/portal/PortalOnboardingForm.tsx`, `src/components/portal/PortalClientList.tsx`
- Modify: `src/lib/onboarding/forms.ts` (`FormFieldView` gains optional `options`, `help`, `placeholder`, `required`, `instructions`, `grantTo`, additive), `src/app/(portal)/portal/page.tsx`, `.env.example` + `docs/environment-variables.md` (`PLATFORM_ACCESS_EMAIL`)
- Test: `src/lib/portal/__tests__/onboarding.test.ts`, `src/actions/__tests__/portal.test.ts`, cases added to `src/lib/tenant/__tests__/tenant-db.integration.test.ts`

**Interfaces:**
- `listPortalClients(agencyId)`: `{ id, businessName, status, projectId, onboardingPct }[]` via `tenantDb` only.
- `getPortalClient(agencyId, clientId)`: `{ id, businessName, status, projectId } | null` via `tenantDb` (another agency's id → `null`).
- `getPortalOnboarding(agencyId, clientId)`: `ProjectFormsView | null`, ownership checked through `tenantDb` first; every field's `grantTo` replaced by `PLATFORM_ACCESS_EMAIL` (unset → `null`, the UI says to ask the account manager).
- `savePortalOnboarding(agencyId, clientId, values)`: ownership through `tenantDb`, then `setProjectFormAnswers`; unknown client → `PortalNotFoundError`.
- Server action `savePortalOnboardingAnswers(clientId, values)`: agency from `agencyAuth()` only (never the body); zod-validated (≤ 200 keys, values ≤ 20 kB as JSON); returns `{ ok: true, completion } | { ok: false, error }`.

- [ ] **Step 1: Failing tests.** Grant-to substitution (set / unset), cross-agency: `getPortalClient(B, aClient)` null, `getPortalOnboarding(B, aClient)` null, `savePortalOnboarding(B, aClient, …)` throws and writes nothing, `listPortalClients(B)` has no `CANARY_A_`; action refuses with no agency session and never reads `agencyId` from input.
- [ ] **Step 2: Implement** the lib, action and pages (StepFields reused; per-step Save; light and dark).
- [ ] **Step 3: Verify** tests, `npm run test:tenant`, tsc, lint; in the browser as `canary-b-owner`: list shows only Canary B clients, editing and saving an answer persists, A's client URL shows not found.

### Task P3: Portal reports (work, performance, monthly highlights)

**Files:** Create `src/lib/portal/reports.ts`, `src/lib/platform/report-data.ts`, `src/components/portal/PortalReports.tsx`; modify `src/app/(portal)/portal/clients/[clientId]/page.tsx`. Test `src/lib/portal/__tests__/reports.test.ts`, cross-agency case in the tenant suite.

**Interfaces:** `getPortalReport(agencyId, clientId, period: "week" | "month")` → `null` for another agency's client, else `{ period, range, work: WorkDone & { gbpPosts }, reviews: ReviewSummary | null, performance: { state: "ready", metrics, dataThrough } | { state: "not_connected" }, highlights: { month, sections: { key, text }[] }[] }`. Ownership through `tenantDb` first; then `workDone` / `reviewSummary` (src/lib/project-analytics/activity.ts) and the magnet trend queries (read-only) for the client's `magnetClientId`; metrics limited to connected sources. `approvedHighlights(magnetClientId, brandName)` (platform helper; MonthlyHighlight is platform-only): APPROVED only, newest 3, `edited ?? paragraphs`, "Magnet Marketing" / "MagnetOS" replaced by the agency's brand.

- [ ] Failing tests → implement → tests, tenant suite, tsc, lint → browser as a canary owner (work section shows the canary tasks moved to done; performance "not connected"; highlights empty) in light and dark.
