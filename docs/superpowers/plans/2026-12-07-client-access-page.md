# Client Access Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-client secret link (`/access/[token]`) where an agency's client grants the agency's own logins access to Business Profile, Search Console, GA4, Google Ads and WordPress through their own invites, with each row verified automatically and progress shown to the agency.

**Architecture:** New `src/lib/client-access/` module (links, targets, steps, verify), two new Prisma models, a generalised `ads-link.ts`, a small GBP invitations helper, token-only public actions for the client page, team + portal actions for the agency's Access panel, and an Access column on the client board.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 (client in `src/generated/prisma/`), Jest, shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-07-client-access-page-design.md` (read it before any task; it is the source of truth for behaviour and copy).

## Global Constraints

- Read `CLAUDE.md` first. Run `npx prisma …`, `npm test`, `npx jest` only from this worktree, whose `.env` points at `platform_dev` with `OUTBOUND_MODE=off` (check `grep -E "^(DATABASE_URL|OUTBOUND_MODE)" .env` before the first run). Never connect to MagnetOS or the magnet DB.
- Never commit, never push (Jom commits when he says so). Never touch `.claude/rules/.impeccable/`.
- Migrations: write `migration.sql` with the Write tool (no PowerShell `Set-Content`). Shadow DB `platform_shadow`.
- Client-facing text (page, email) must never contain "Magnet", "MagnetOS", "Reporting CEO", the `PLATFORM_NAME` value, `reporting.ceo` or `info@team.marketing`. Only the agency's name, logo and accent.
- The grey (platform) account and grey Ads manager are never shown on the access page (spec decision 1).
- Every outbound write goes through `assertOutboundAllowed(channel, target)` from `src/lib/platform/outbound.ts`: email (`sendEmail` does it), `"ads"` link request, `"gbp"` invitation accept. Reads (listing properties, link status, WordPress `GET users/me`) are not guarded.
- Portal code reads only through `tenantDb(agencyId)`; never `@/lib/prisma` in portal files. `ClientAccessLink` → `PLATFORM_ONLY_MODELS`, `ClientAccessItem` → `TENANT_MODELS` via `clientAccount`.
- Public page actions take the token, never a client id, and never call `auth()`.
- UI: semantic tokens only (`bg-card`, `text-foreground`, `border-border`…), light + dark, works at 375 px. Read `docs/ui-patterns.md` before UI tasks.
- Item keys: `"GBP" | "GSC" | "GA" | "ADS" | "WORDPRESS"`. States: `"WAITING" | "DONE" | "NEEDS_PICK" | "INVITE_PENDING" | "PROBLEM" | "SKIPPED" | "OFF"`.
- Item → service map for the Google rows: GBP→`GOOGLE_GBP`, GSC→`GOOGLE_GSC`, GA→`GOOGLE_GA`, ADS→`GOOGLE_ADS`.

## Review Focus

1. **Client website missing or a shared host** (`ClientAccount.website` null, or a `SHARED_HOSTS` domain): the match must never auto-link by domain; GBP may still match by unique normalised name; everything else stays WAITING. → test in Task 5.
2. **Two clients of the same agency on one domain**: a visible property owned by another client is never linked to this one. → test in Task 5.
3. **Client pastes a WordPress URL with `/wp-admin/`, no scheme, or a trailing slash**: normalised to `https://host` before the check. → test in Task 5.
4. **Revoked link opened, archived client, or random token**: neutral "This link is no longer active." page that shows no agency or client name; every action refuses. → test in Task 6.
5. **Agency's reporting login turns BROKEN after the client already finished a row**: DONE rows stay DONE (no re-check of DONE rows); open rows go PROBLEM for the agency, the client sees "We're checking this". → test in Task 5.

---

### Task 1: Models, migration and access links

**Files:**
- Modify: `prisma/schema.prisma` (add the two models from the spec's Data section, with `tokenEnc`; back-relations `accessLinks ClientAccessLink[]` and `accessItems ClientAccessItem[]` on `ClientAccount`)
- Create: `prisma/migrations/20261207120000_client_access/migration.sql` (generate with `npx prisma migrate dev --create-only --name client_access`, then check it only creates the two tables, indexes and FKs)
- Modify: `src/lib/tenant/model-paths.ts` (`ClientAccessItem: ["clientAccount", "clientAccountId", "ClientAccount"]` in TENANT_MODELS; `"ClientAccessLink"` in PLATFORM_ONLY_MODELS)
- Create: `src/lib/client-access/links.ts`
- Test: `src/lib/client-access/__tests__/links.test.ts` (mocked prisma, pattern of `src/lib/reports/__tests__/links.test.ts`)

**Interfaces — Produces:**
- `hashAccessToken(token: string): string` (sha256 hex)
- `accessLinkUrl(token: string): string` → `${NEXT_PUBLIC_APP_URL without trailing /}/access/${token}`
- `issueAccessLink(clientAccountId: string, agencyId: string, createdById: string): Promise<{ id: string; url: string }>` — 32 random bytes base64url; stores `tokenHash` and `tokenEnc = encryptKey(token)`; in one `$transaction` revokes the client's open links (`revokedAt: now`) then creates.
- `resolveAccessLink(token: string): Promise<{ linkId: string; clientAccountId: string; agencyId: string } | null>` — null for unknown, revoked, or a client whose `status` is not ACTIVE or whose `agencyId` differs from the link's; sets `lastOpenedAt`.
- `currentAccessLink(agencyId: string, clientAccountId: string): Promise<{ id: string; url: string; createdAt: Date; lastOpenedAt: Date | null } | null>` — the open link, URL rebuilt from `decryptKey(tokenEnc)`; agency-scoped `where`.
- `revokeAccessLinks(agencyId: string, clientAccountId: string): Promise<void>`

- [ ] **Step 1:** Add the models and back-relations; run `npx prisma format` and `npx prisma migrate dev --create-only --name client_access`; read the SQL. Then `npx prisma migrate dev` (applies to `platform_dev`) and `npx prisma generate`. Expected: migration applied, client generated.
- [ ] **Step 2:** Add both models to `model-paths.ts`. Run `npx jest src/lib/tenant/__tests__/model-paths.test.ts`. Expected: PASS.
- [ ] **Step 3: Write failing tests** in `links.test.ts`:
  - `issued token resolves to its client and agency` (url starts with `https://app.example.com/access/`; `resolveAccessLink(token)` → `{ clientAccountId: "c1", agencyId: "a1", linkId }`)
  - `issuing a new link revokes the old one` (old token → null, new → resolves)
  - `only the hash and ciphertext are stored` (stored `tokenHash` = sha256(token), `tokenEnc !== token`)
  - `archived client or another agency's client resolves to null`
  - `currentAccessLink returns the same url and is scoped by agency` (`currentAccessLink("a2","c1")` → null)
  - `unknown and empty tokens resolve to null`
- [ ] **Step 4:** Run `npx jest src/lib/client-access/__tests__/links.test.ts` → FAIL (module missing).
- [ ] **Step 5:** Implement `links.ts` (`encryptKey` / `decryptKey` from `@/lib/agents/security/crypto`).
- [ ] **Step 6:** Run the test → PASS. Run `npx tsc --noEmit` → clean.

---

### Task 2: Grant-to targets and step text

**Files:**
- Create: `src/lib/client-access/types.ts`, `src/lib/client-access/targets.ts`, `src/lib/client-access/steps.ts`
- Test: `src/lib/client-access/__tests__/targets.test.ts`, `src/lib/client-access/__tests__/steps.test.ts`

**Interfaces — Produces (`types.ts`):**
```ts
export type AccessItemKey = "GBP" | "GSC" | "GA" | "ADS" | "WORDPRESS";
export const ACCESS_ITEMS: AccessItemKey[] = ["GBP", "GSC", "GA", "ADS", "WORDPRESS"];
export type AccessState = "WAITING" | "DONE" | "NEEDS_PICK" | "INVITE_PENDING" | "PROBLEM" | "SKIPPED" | "OFF";
export const ITEM_SERVICE: Record<Exclude<AccessItemKey, "WORDPRESS">, ClientGoogleService>;
export type AccessTarget =
  | { item: "GBP" | "GSC" | "GA"; kind: "email"; email: string; agencyLoginId: string }
  | { item: "ADS"; kind: "email"; email: string; agencyLoginId: string }          // email mode
  | { item: "ADS"; kind: "manager"; managerCustomerId: string }                    // manager mode, shown as 123-456-7890
  | { item: "WORDPRESS"; kind: "email"; email: string }
  | { item: AccessItemKey; kind: "waiting"; agencyReason: string };              // agencyReason shown to the agency only
```
- `accessTargets(agencyId: string): Promise<{ offered: AccessItemKey[]; targets: Record<AccessItemKey, AccessTarget> }>` in `targets.ts`.
  - Reporting login = oldest `AgencyGoogleLogin` with `status: "CONNECTED"` for the agency (`orderBy: createdAt asc`). None, or only BROKEN ones → `waiting` with `agencyReason` "Connect your Google reporting login" / "Reconnect your Google reporting login".
  - ADS: `AgencyConnection` GOOGLE_ADS that is CONNECTED and has a `managerCustomerId` (read via `getConnectionSecrets` from `src/lib/agencies/connections.ts`) → manager; else reporting login → email; else waiting. A BROKEN Ads connection → waiting "Reconnect your Google Ads manager" (no drop to email mode).
  - WORDPRESS: `Agency.replyToEmail` trimmed → email; empty → waiting "Set a client reply-to email".
  - `offered`: GSC, GA need `tool:analytics`; GBP `tool:gbp` or `tool:analytics`; ADS `tool:lsa` or `tool:analytics`; WORDPRESS `tool:content` or `tool:photos` or any feature starting with `automation:blog` or `automation:photo` (confirm keys with `grep -rn "key:" src/lib/automations` and adjust the prefix list). Use `agencyHasFeature` (HOUSE gets everything).
- `formatManagerId(id: string): string` → `"123-456-7890"`.
- `steps.ts`: `accessSteps(target: AccessTarget): { title: string; steps: string[]; helpUrl: string | null; copyValue: string | null }` — titles "Google Business Profile", "Search Console", "Google Analytics (GA4)", "Google Ads", "WordPress website". Step text adapted from `src/lib/intake/access-steps.ts` with permission words from the spec table (Manager / Restricted / Viewer / Read only / Editor; Ads manager mode: "Enter your 10-digit customer ID below, then in Google Ads open Admin → Access and security → Managers and accept the request from {formatted id}"; WordPress: Users → Add New with the email, role Editor, then on that user's profile create an Application Password named after the agency and paste it below). `waiting` → `{ title, steps: ["Your agency is still setting this up. We'll show the steps here."], helpUrl: null, copyValue: null }`. `helpUrl`: Google's own help page for each service (GBP `https://support.google.com/business/answer/3403100`, GSC `https://support.google.com/webmasters/answer/7687615`, GA `https://support.google.com/analytics/answer/9305788`, Ads users `https://support.google.com/google-ads/answer/6372672`, Ads manager `https://support.google.com/google-ads/answer/7459601`, WordPress `https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/`).

- [ ] **Step 1: Write failing tests** (`targets.test.ts`, prisma + connections mocked, two agencies):
  - `agency A with a reporting login: GBP/GSC/GA/ADS show its email; WORDPRESS shows replyToEmail`
  - `agency B with an own Ads manager: ADS is manager mode with that id`
  - `no reporting login: GBP/GSC/GA are waiting with "Connect your Google reporting login"`
  - `BROKEN Ads connection: ADS waits, never email mode`
  - `the grey account is never a target` (PlatformConnection present, no agency login → still waiting; no target contains the grey email)
  - `offered follows features` (only `tool:analytics` → GBP, GSC, GA, ADS; no WORDPRESS)
  - `steps.test.ts`: `no client-facing text contains platform names` (render every target kind; join all strings; assert none of `/magnet|reporting ceo|reporting\.ceo|team\.marketing/i` and not `process.env.PLATFORM_NAME`), `manager id is formatted 123-456-7890`, `waiting rows carry no address`.
- [ ] **Step 2:** Run both tests → FAIL.
- [ ] **Step 3:** Implement `types.ts`, `targets.ts`, `steps.ts`.
- [ ] **Step 4:** Run → PASS; `npx tsc --noEmit` clean.

---

### Task 3: Ads link from any manager

**Files:**
- Modify: `src/lib/platform/ads-link.ts`
- Test: `src/lib/platform/__tests__/ads-link.test.ts` (extend; existing cases must still pass)

**Interfaces — Produces:**
- `export async function assertAdsIdFree(clientAccountId: string, customerId: string): Promise<void>` (renamed export of `assertIdFree`; keep internal callers).
- `export type AdsManagerLogin = { managerId: string; headers: Record<string, string>; pinned: "GREY" | "AGENCY" }`
- `export async function agencyManagerLogin(agencyId: string): Promise<AdsManagerLogin>` — `resolveLogin({ agencyId, service: "GOOGLE_ADS", pinned: "AGENCY" })` + `resolvedLoginFrom`, headers like `greyHeaders()` with the agency's manager id and developer token.
- `export async function sendAdsLinkRequestFrom(manager: AdsManagerLogin, clientAccountId: string, rawCustomerId: string): Promise<{ status: AdsLinkStatus; resourceName: string | null }>` — the body of today's `sendAdsLinkRequest` after the feature check; `assertOutboundAllowed("ads", customerId)` first; on success records the id and link status and, for `pinned: "AGENCY"`, sets the GOOGLE_ADS `ClientDataSource.pinned = "AGENCY"` only if that client has no other active Ads id.
- `export async function readAdsLinkStatusFrom(manager: AdsManagerLogin, clientAccountId: string, rawCustomerId: string): Promise<AdsLinkStatus>` — reads and stores via `setAdsLinkStatus`.
- `sendAdsLinkRequest` / `getAdsLinkStatus` keep their signatures and behaviour (they call the `…From` versions with the grey login). Feature check stays in `sendAdsLinkRequest` only (the access page checks features through `offered`).

- [ ] **Step 1: Write failing tests:** `agency manager: request goes to customers/<agencyManager>/customerClientLinks:mutate with login-customer-id = agency manager`, `OUTBOUND_MODE=off refuses before any fetch` (expect `OutboundBlockedError`, `fetch` not called), `another client's id is refused` (`DataSourceIdTakenError`), `readAdsLinkStatusFrom stores ACTIVE`.
- [ ] **Step 2:** Run `npx jest src/lib/platform/__tests__/ads-link.test.ts` → new cases FAIL.
- [ ] **Step 3:** Refactor `ads-link.ts` as above (no duplicated GAQL).
- [ ] **Step 4:** Run → all PASS (old and new). Run `npx jest src/lib/platform/__tests__/client-login-callers.test.ts` → PASS.

---

### Task 4: Business Profile invitations

**Files:**
- Create: `src/lib/gbp/invitations.ts`
- Test: `src/lib/gbp/__tests__/invitations.test.ts`

**Interfaces — Produces:**
- `export type GbpInvitation = { name: string; targetTitle: string | null; targetWebsite: string | null; role: string | null }`
- `export async function listGbpInvitations(accessToken: string): Promise<GbpInvitation[]>` — `GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts` (paged), then `GET …/v1/{account}/invitations` per account (`targetLocation.locationName` / `targetAccount.accountName` → `targetTitle`; location website when the API gives `targetLocation.address`/none → null). Calls bounded by `createLimiter(4)`. Errors via `googleApiErrorText`.
- `export async function acceptGbpInvitation(accessToken: string, invitationName: string): Promise<void>` — `assertOutboundAllowed("gbp", invitationName)` first, then `POST …/v1/{invitationName}:accept`.

- [ ] **Step 1: Write failing tests** (fetch mocked): `lists invitations across two accounts`, `accept is refused when OUTBOUND_MODE=off and fetch is not called`, `accept posts to <name>:accept when OUTBOUND_MODE=live`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.

---

### Task 5: Verification engine

**Files:**
- Create: `src/lib/client-access/verify.ts`, `src/lib/client-access/items.ts`
- Test: `src/lib/client-access/__tests__/verify.test.ts` (prisma, resolver, listers, ads-link, gbp invitations and `fetch` mocked)

**Interfaces — Consumes:** Task 2 `accessTargets`, `ITEM_SERVICE`; Task 3 `agencyManagerLogin`, `readAdsLinkStatusFrom`; Task 4 `listGbpInvitations`, `acceptGbpInvitation`; existing `gbpLocations`, `gscSites`, `gaProperties`, `adsCustomers` (`src/lib/platform/visible-properties.ts`), `resolveLogin` + `resolvedLoginFrom`, `addClientDataSourceId`, `anyOwnerOfExternalId`, `clientExternalIds`, `normalizeDomain` / `domainsOverlap` / `normalizeName` + `SHARED_HOSTS` (`src/lib/agency-workspace/match.ts`), `saveWordPressCreds` (below).

**Interfaces — Produces:**
- `items.ts`:
  - `export type AccessItemView = { item: AccessItemKey; state: AccessState; detail: string | null; target: AccessTarget; doneAt: string | null; skippedByClient: boolean; adsCustomerId: string | null }`
  - `export async function loadAccessItems(db: TenantDbOrPrisma, agencyId: string, clientAccountId: string): Promise<AccessItemView[]>` — creates missing rows (WAITING; `OFF` when the service is in `ClientAccount.unusedServices`), returns only `offered` items in `ACCESS_ITEMS` order.
  - `export async function setItemSkipped(agencyId: string, clientAccountId: string, item: AccessItemKey, skipped: boolean, by: "client" | "agency"): Promise<void>` — client → SKIPPED / back to WAITING; agency → OFF / back to WAITING; for Google items adds/removes the service in `unusedServices`.
  - `export async function resetItem(agencyId: string, clientAccountId: string, item: AccessItemKey): Promise<void>` — back to WAITING, clears `adsCustomerId`, `detail`, `doneAt`; never deletes data sources.
  - `export function accessSummary(items: Pick<AccessItemView, "state">[]): { done: number; offered: number }` — offered excludes SKIPPED/OFF; done counts DONE.
- `verify.ts`:
  - `export async function checkAccess(clientAccountId: string, opts?: { items?: AccessItemKey[]; force?: boolean; now?: Date }): Promise<AccessItemView[]>` — skips DONE/SKIPPED/OFF rows; throttle 60 s on `checkedAt` unless `force` (force still ≥ 10 s); each row in its own try; writes `state`, `detail`, `checkedAt`, `doneAt`.
  - `export async function submitAdsCustomerId(clientAccountId: string, raw: string): Promise<{ ok: true; state: AccessState } | { ok: false; error: string }>` — manager mode: validate (10 digits), `assertAdsIdFree`, store `adsCustomerId`, `sendAdsLinkRequestFrom(agencyManagerLogin)`; `OutboundBlockedError` → keep WAITING with detail "Link request not sent yet" and return `{ ok: true, state: "WAITING" }`. Email mode: store `adsCustomerId` and run the check.
  - `export async function submitWordPress(clientAccountId: string, input: { siteUrl: string; username: string; appPassword: string }): Promise<{ ok: true } | { ok: false; error: string }>` — refuses when the row is DONE; `normalizeWpUrl`; `GET {site}/wp-json/wp/v2/users/me?context=edit` (Basic auth, 15 s timeout); errors per spec copy ("That password didn't work", "Give this user the Editor role", "We couldn't reach your site's WordPress"); on success `saveWordPressCreds`, DONE.
  - `export function normalizeWpUrl(raw: string): string | null` — adds `https://`, strips path from `/wp-admin` or `/wp-login.php` onward, strips trailing `/`; invalid → null.
  - `export async function saveWordPressCreds(clientAccountId: string, creds: { siteUrl: string; username: string; appPassword: string }): Promise<void>` — upsert `BlogAutomationConfig` wp fields (`encryptKey`); also `PhotoAutomationConfig` when the agency has `tool:photos` or an `automation:photo*` feature (only if that config exists or can be created with its defaults; check its required fields in the schema).
- Match rule exactly as the spec's "Verification" section (including the pinning rule). GBP name match only when exactly one visible location's `normalizeName(title)` equals the client's `normalizeName(businessName)`.

- [ ] **Step 1: Write failing tests** (two agencies' clients in fixtures):
  - GBP: `pending invitation for the client is accepted, then the location is linked → DONE` (`OUTBOUND_MODE=live` in that test); `OUTBOUND_MODE=off → INVITE_PENDING, accept not called`; `already-linked location visible → DONE`.
  - GSC: `one matching sc-domain property → linked, pinned to the reporting login, DONE`; `two matches → NEEDS_PICK, nothing linked`; `no match → WAITING`; `match owned by another client → WAITING` (Review Focus 2); `client website null or shared host → no domain link` (Review Focus 1).
  - GA: `stream URL on the client's domain → DONE`; `existing GA ids on a different login → NEEDS_PICK "Already linked through another login", no re-pin`.
  - ADS manager: `submitAdsCustomerId with OUTBOUND off → WAITING "Link request not sent yet"`; `link status ACTIVE → DONE`; `PENDING → WAITING`; `9 digits → error`.
  - ADS email: `typed id visible to the reporting login → linked → DONE`.
  - WordPress: `200 with editor role → DONE and creds saved encrypted`; `401 → "That password didn't work"`; `subscriber role → "Give this user the Editor role"`; `network error → PROBLEM`; `normalizeWpUrl("example.com/wp-admin/") === "https://example.com"` (Review Focus 3); `DONE row can't be overwritten`.
  - Errors: `BROKEN reporting login → open rows PROBLEM with agency detail, DONE rows untouched` (Review Focus 5).
  - Throttle: `second call within 60 s makes no Google calls`.
  - Skip: `client skip of GA adds GOOGLE_GA to unusedServices; undo removes it`.
- [ ] **Step 2:** Run `npx jest src/lib/client-access/__tests__/verify.test.ts` → FAIL.
- [ ] **Step 3:** Implement `items.ts` and `verify.ts`.
- [ ] **Step 4:** Run → PASS; `npx tsc --noEmit` clean.

---

### Task 6: The client's page

**Files:**
- Create: `src/actions/client-access-public.ts` (`"use server"`), `src/app/access/[token]/page.tsx`, `src/components/client-access/AccessPage.tsx`, `src/components/client-access/AccessRow.tsx`
- Modify: `src/lib/platform/client-surface.ts` (add `pathname.startsWith("/access/")`), `src/lib/platform/client-routes.ts` (public `"/access"`), `src/proxy.ts` (same `no-store` + `X-Robots-Tag: noindex` as `/r/`), `src/lib/intake/rate-limit.ts` only if a generic export is needed (prefer calling `checkIntakeRateLimit("access:"+hash, ip)`).
- Test: `src/app/access/__tests__/no-platform-brand.test.ts` (pattern of `src/app/r/__tests__/no-platform-brand.test.ts`), `src/actions/__tests__/client-access-public.test.ts`, extend `src/lib/platform/__tests__/proxy-client-surface.test.ts`

**Interfaces — Produces (all take `token: string` first; each resolves it with `resolveAccessLink`, rate limits by IP + token hash, returns `{ ok: false, error: "This link is no longer active." }` when null):**
- `getAccessPage(token)` → `{ ok: true; agency: { name: string; logoUrl: string | null; accent: string | null }; businessName: string; items: PublicAccessItem[] }` where `PublicAccessItem = { item; state; title; steps; helpUrl; copyValue; adsMode: "manager" | "email" | null; wordpressDone: boolean }` — no `detail`, no `agencyReason`, PROBLEM is shown as "checking". Runs `checkAccess` (throttled) first.
- `checkAccessNow(token, item)`, `skipAccessItem(token, item, skipped: boolean)`, `submitAdsId(token, raw)`, `submitWordPressAccess(token, { siteUrl, username, appPassword })` → same `{ ok, items }` shape.
- Page: server component; `generateMetadata` → agency name or "Link not active", `robots: noindex`. Layout and copy as the spec's sketch: header (logo/initial + agency name), "Give {agency} access", "{business} · {done} of {offered} done", progress bar, rows (one open at a time, client component), copy button on `copyValue`, "I've done this, check now", "I don't use this" / "Undo", Ads id field (manager mode required, email mode optional), WordPress form (site URL, username, app password; `autoComplete="off"`, password field type), all-set message "All set. Thank you!". Agency accent via the `.client-surface` CSS hook.

- [ ] **Step 1: Write failing tests:**
  - `client-access-public.test.ts`: `a token only reaches its own client` (two agencies; token A with item actions never touches client B's rows), `revoked token, archived client and random token → "This link is no longer active."` (Review Focus 4), `public items carry no detail or agency-only reason`, `rate limit refuses after the limit`.
  - `no-platform-brand.test.ts`: render `AccessPage` with fixtures for every target kind; output contains the agency name and none of the banned strings.
  - proxy test: `/access/x` is a client surface with `no-store` and `noindex`.
- [ ] **Step 2:** Run the three tests → FAIL.
- [ ] **Step 3:** Implement actions, page and components.
- [ ] **Step 4:** Run → PASS; `npx tsc --noEmit`; `npx jest src/actions/__tests__/use-server-exports.test.ts` → PASS.

---

### Task 7: Agency actions and the link email

**Files:**
- Create: `src/actions/client-access.ts` (`"use server"`; team + portal entry points), `src/lib/client-access/email.ts`, email template in `src/lib/email-templates` (follow how `ClientInviteEmail` is defined and exported there)
- Test: `src/actions/__tests__/client-access.test.ts`

**Interfaces — Produces:**
- Panel data: `type AccessPanel = { link: { url: string; createdAt: string; lastOpenedAt: string | null } | null; items: (AccessItemView & { title: string; agencyHint: string | null })[]; summary: { done: number; offered: number }; contactEmail: string | null }` — `agencyHint` = the `waiting` target's `agencyReason` or the row `detail`.
- Team (ADMIN/MANAGER via `requireAdminOrManager` + `teamMayConnectReportingLogin`, client must have `agencyId` from the argument): `getTeamAccessPanel(agencyId, clientAccountId, refresh?: boolean)`, `teamNewAccessLink(agencyId, clientAccountId)`, `teamEmailAccessLink(agencyId, clientAccountId)`, `teamSetAccessItemOff(agencyId, clientAccountId, item, off: boolean)`, `teamResetAccessItem(agencyId, clientAccountId, item)`.
- Portal (`portalAuth()` read, `requirePortalWrite()` write, ownership via `tenantDb(me.agencyId).clientAccount.findFirst({ where: { id } })` first; another agency's id → `{ ok: false, error: "Forbidden" }`): `getPortalAccessPanel(clientAccountId, refresh?)`, `portalNewAccessLink`, `portalEmailAccessLink`, `portalSetAccessItemOff`, `portalResetAccessItem`.
- Getting the panel issues a link if the client has none.
- `sendAccessLinkEmail(clientAccountId: string, url: string): Promise<SendEmailResult>` in `email.ts` — `sendEmail({ to: contactEmail, cc: ccEmails, subject: "{agency} needs a few accesses to start on your account", react: …, context: { clientAccountId, kind: "requested" } })`; brand from `brandForContext`. No contact email → `{ success: false, error: "Add a contact email for this client first" }`.
- Every action returns `{ ok: true, … } | { ok: false, error: string }` and calls `revalidatePath` for the client page and board.

- [ ] **Step 1: Write failing tests:** `agency B's portal user can't read or change agency A's client access` (all portal actions → Forbidden), `team action with a mismatched agencyId → not found`, `email link with OUTBOUND_MODE=off sends nothing` (assert `OutboundBlockedError`/failure surfaced and Gmail send not called — mock at the Gmail layer as `src/actions/__tests__/white-label-sends.test.ts` does), `email uses kind "requested" and the client as context`, `email text contains the agency name and none of the banned strings`, `portal preview (requirePortalWrite refuses) can read but not write`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npx jest src/actions/__tests__/use-server-exports.test.ts` → PASS.

---

### Task 8: Access panel, board column and Needs you

**Files:**
- Create: `src/components/agency-workspace/ClientAccessPanel.tsx`
- Modify: `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx` (panel after Data sources, `scope="team"`, `id="access"`), `src/app/(portal)/portal/clients/[clientId]/page.tsx` (same, `scope="portal"`), `src/lib/agency-workspace/board.ts` (`BoardRow.access: { done: number; offered: number; state: "none" | "partial" | "done" | "no_link" }`, read via `tenantDb` from `ClientAccessItem` + `ClientAccessLink` existence; Needs you: `"Accept the Business Profile invite for {client}"` for INVITE_PENDING, `"Pick the property for {client}"` for NEEDS_PICK, both `action: "link"`), `src/components/agency-workspace/ClientBoard.tsx` (Access column, `{done}/{offered}` pill in `StatusPill` style, links to the client page `#access`)
- Test: extend `src/lib/agency-workspace/__tests__/board.test.ts`

**Interfaces — Consumes:** Task 7 panel actions; Task 5 `accessSummary`.

Panel layout: header "Client access" + summary; buttons Copy link (navigator.clipboard, toast via sonner), Email link (shows result text), New link (confirm dialog: "The old link will stop working"), Refresh; one row per item with state pill, the address shown to the client (or the `agencyHint` with a link: reporting login → `?view=accounts#connected-accounts` on team / portal accounts page), Turn off/on, Reset (confirm). `readOnly` prop hides writes (team MEMBER, portal preview).

- [ ] **Step 1: Write failing tests** in `board.test.ts`: `access summary counts DONE over offered, skipped excluded`, `no link → state "no_link"`, `INVITE_PENDING and NEEDS_PICK appear in Needs you`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement board changes, panel, page wiring. **Step 4:** Run `npx jest src/lib/agency-workspace` → PASS; `npx tsc --noEmit` and `npm run lint` clean.

---

### Task 9: Docs, full checks and UI verification

**Files:**
- Modify: `.claude/rules/agency-workspace.md` (new "## Client access page" section: route, models, targets order, verification rules, actions, tests; add paths `src/lib/client-access/**`, `src/app/access/**`, `src/components/client-access/**`, `src/actions/client-access*.ts`, `src/lib/gbp/invitations.ts` to its frontmatter; keep under 40,000 chars), `CLAUDE.md` feature index row ("Client access page (`/access/[token]`, grants + verification)" → `.claude/rules/agency-workspace.md`), `docs/architecture.md` directory map line for `src/lib/client-access/`.

- [ ] **Step 1:** Update the docs above.
- [ ] **Step 2:** Run `npx tsc --noEmit` → clean; `npm run lint` → clean; `npx jest src/lib/client-access src/actions/__tests__/client-access src/app/access src/lib/platform/__tests__/ads-link.test.ts src/lib/gbp src/lib/agency-workspace src/lib/tenant/__tests__/model-paths.test.ts src/lib/platform/__tests__/proxy-client-surface.test.ts` → all PASS.
- [ ] **Step 3:** Seed a test client on `platform_dev` (an existing demo agency client), issue a link from the team client page, then check `/access/<token>` with `npm run dev` in light and dark at 375 px and desktop, and the team panel and board column in both modes. Screenshot each.
