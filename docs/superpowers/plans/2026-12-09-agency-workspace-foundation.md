# Agency workspace foundation (steps 0-2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-agency Run now switches, one portal navigation for team and agency with Settings tabs, Magnet as a regular agency, agency users invited by the agency, and agencies connecting their own accounts.

**Architecture:** Run now permissions are extra keys in `Agency.features` (`run:<tool>`), checked server-side. The portal sidebar becomes the only navigation inside an agency (switcher in its header, `PortalTeamBar` removed); `/portal/settings` gets tabs open to agency users, whose writes go through portal actions (`requirePortalWrite()`, agency id from the session, `tenantDb`) that call the same lib helpers as the team actions. Agency invites are single-use hashed tokens (`AgencyInvite`), accepted through a new NextAuth credentials provider so they work while email is off.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + PostgreSQL, NextAuth 5 (JWT, credentials), Jest.

**Spec:** `docs/superpowers/specs/2026-12-09-agency-workspace-tools-design.md` (§3, §4, §5, §6.4, §7, §8, §9 steps 0-2, §12). Tool pages (spec §6.1-6.3, build steps 3-7) are a separate plan.

## Global Constraints

- Run npm, prisma and jest only with `.env` on `platform_dev` / `platform_shadow` and `OUTBOUND_MODE=off`. Write `migration.sql` with the Write tool only (no PowerShell `Set-Content`).
- Portal code reaches the database only through `tenantDb(agencyId)`; the agency id always comes from `portalAuth()` / `agencyAuth()`, never from a query string or form body.
- Every portal write calls `requirePortalWrite()` (team MEMBER → `TEAM_READ_ONLY`) and is listed in `src/actions/__tests__/portal-write-guard.test.ts`.
- OWNER and STAFF have the same rights; `agencyRole` is not used for permissions.
- One write path: a portal action and its team action call the same `src/lib/` helper.
- Every new Prisma model goes in `TENANT_MODELS` or `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`). `AgencyInvite` → `PLATFORM_ONLY_MODELS`.
- Nothing agency-facing shows "Magnet", "MagnetOS", the grey account address (`info@team.marketing` / `PLATFORM_GOOGLE_EMAIL`), raw provider errors or our costs. Grey-account services read "Managed by your account manager".
- UI works in light and dark mode with semantic tokens only.
- Copy (exact): "Agency can press Run now"; "Ask your account manager to run this."; "Contact your account manager to add this"; "Managed by your account manager"; "Automatic runs are off for your plan." (used in the tool-pages plan).
- Run now keys: `run:gbp`, `run:lsa`, `run:content`, `run:seo-fixes`, `run:map-grids`; off by default (not in `DEFAULT_AGENCY_FEATURES`); team viewers are never blocked by them.
- Invite tokens: 7 days, single use, sha256 hash stored, link shown once; resend cancels the old one.
- Commits: lowercase prefix (`feat(agency):` etc.), trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, stage files by path. Never push.

Out of scope here (tool-pages plan): the tool pages themselves, the `PORTAL_TOOL_PAGES` entries, and gating Run now for GBP, LSA, Content and SEO Fixes with `portalMayRunNow` (only map grids has a portal Run now today).

## Review Focus

1. An email or chat app previewing the invite link (a GET) must not use up the invite; only the person's click on "Join" does. → Task 8 test `GET /join/[token] does not claim`.
2. Re-inviting someone who was removed from the same agency should reactivate them, not refuse "already a user". → Task 7 test `re-invite of a removed user of the same agency reactivates`.
3. A removed agency user who is still signed in must lose access on their next request. → Task 7 test `removed user: agencyAuth returns null`.
4. A team member who switches agency while a Google consent screen is open must not save the login onto the newly picked agency. → Task 10 test `callback refuses when the session agency differs from state`.
5. After the HOUSE exemption goes, Magnet's scheduled automations must keep including its clients (they run off `featureClientWhere`). → Task 3 test `featureClientWhere includes Magnet clients once the key is stored`.

---

### Task 1: Run now permission keys

**Files:**
- Modify: `src/lib/agencies/constants.ts` (after `automationFeature`, ~l.113)
- Modify: `src/lib/agencies/features.ts`
- Modify: `src/actions/agencies.ts:198` (`setAgencyFeatures`)
- Test: `src/lib/agencies/__tests__/run-now.test.ts` (new), existing `setAgencyFeatures` tests in `src/actions/__tests__/` (find with `grep -rl setAgencyFeatures src/actions/__tests__`)

**Interfaces:**
- Produces: `RUN_NOW_TOOLS = ["gbp","lsa","content","seo-fixes","map-grids"] as const`; `type RunNowTool = typeof RUN_NOW_TOOLS[number]`; `runNowPermission(tool: RunNowTool): string` → `` `run:${tool}` ``; `RUN_NOW_PERMISSIONS: readonly string[]` (the five keys); `RUN_NOW_TOOL_FEATURE: Record<RunNowTool, ToolFeature>` (`gbp→tool:gbp`, `lsa→tool:lsa`, `content→tool:content`, `seo-fixes→tool:seo-fixes`, `map-grids→tool:map-grids`); `RUN_NOW_REFUSED = "Ask your account manager to run this."`.
- Produces (features.ts): `agencyMayRunNow(agency: { kind: string; features: string[] }, tool: RunNowTool): boolean` — true only when both `agencyHasFeature(agency, RUN_NOW_TOOL_FEATURE[tool])` and `agency.features.includes(runNowPermission(tool))`. `portalMayRunNow(me: PortalContext, tool: RunNowTool): Promise<boolean>` — team viewer → true; agency viewer → loads the agency (`prisma.agency.findUnique({ where: { id: me.agencyId }, select: { kind, features } })`) and returns `agencyMayRunNow`.

- [ ] **Step 1: Write the failing tests** in `run-now.test.ts`:
  - `agencyMayRunNow` false for `{kind:"WHITE_LABEL", features:["tool:map-grids"]}` and `"map-grids"`; true with `["tool:map-grids","run:map-grids"]`; false with `["run:map-grids"]` only (tool off).
  - `portalMayRunNow` true for `{viewer:"team", teamRole:"ADMIN", canWrite:true, agencyId:"a", userId:"u"}` without touching prisma; false for an agency viewer whose agency has no `run:gbp`.
  - `setAgencyFeatures("agB", ["tool:gbp","run:gbp","run:bogus"])` stores `["tool:gbp","run:gbp"]` (unknown `run:` keys dropped).
- [ ] **Step 2:** `npx jest src/lib/agencies/__tests__/run-now.test.ts` → FAIL (`agencyMayRunNow` not exported).
- [ ] **Step 3:** Add the constants and the two functions. In `setAgencyFeatures`, accept input keys in `RUN_NOW_PERMISSIONS` alongside `TOOL_FEATURES` and `automation:*`, for every agency kind (the HOUSE branch keeps `run:*` from input too; Task 3 removes that branch).
- [ ] **Step 4:** Run the tests in Step 1 plus `npx jest src/lib/agencies src/actions/__tests__/agencies` → PASS.
- [ ] **Step 5:** Commit `feat(agency): run now permission keys per agency and tool`.

### Task 2: Run now switches on the Features card, gate map grids Run now

**Files:**
- Modify: `src/components/admin/agencies/AgencyFeatures.tsx`
- Modify: `src/actions/portal-map-grids.ts:108` (`runPortalMapGridNow`)
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` (~l.265-273, MapGridPanel mount)
- Modify: `src/components/map-grids/MapGridPanel.tsx` (prop for hiding Run now)
- Test: `src/actions/__tests__/portal-map-grids.test.ts`, `src/components/admin/agencies/__tests__/agency-features.test.tsx` (new or existing)

**Interfaces:**
- Consumes: Task 1 `RUN_NOW_TOOLS`, `runNowPermission`, `RUN_NOW_TOOL_FEATURE`, `portalMayRunNow`, `RUN_NOW_REFUSED`.
- Produces: `MapGridPanel` prop `canRunNow: boolean` (default `true` for team pages).

- [ ] **Step 1: Write the failing tests:**
  - `portal-map-grids.test.ts`: `runPortalMapGridNow` as agency `staffB` whose agency features are `["tool:map-grids"]` returns `{ ok:false, error:"Ask your account manager to run this." }` and `startMapGridRun` is not called; with `["tool:map-grids","run:map-grids"]` it calls `startMapGridRun`; a team ADMIN viewer with no `run:` key calls it; agency B with `run:map-grids` running agency A's client id → `Forbidden` (existing ownership path, unchanged order: ownership first, then permission).
  - `agency-features.test.tsx`: for each tool in `RUN_NOW_TOOLS` whose feature is on, a switch labelled "Agency can press Run now" renders under it; toggling it calls `setAgencyFeatures` with `run:<tool>` added; no switch renders for a tool that is off.
- [ ] **Step 2:** Run both files → FAIL.
- [ ] **Step 3:** In `runPortalMapGridNow`, after the ownership and `agencyHasMapGrids` checks, `if (!(await portalMayRunNow(me, "map-grids"))) return { ok:false, error: RUN_NOW_REFUSED }`. Client page passes `canRunNow={await portalMayRunNow(me, "map-grids")}`; `MapGridPanel` hides the Run now button when false. Features card: nested switch row under each on tool (same switch component and save path as the tool switches).
- [ ] **Step 4:** Run both files plus `npx jest src/actions/__tests__/portal-write-guard.test.ts` → PASS. Check the agency page Features card in the browser (light and dark).
- [ ] **Step 5:** Commit `feat(agency): team switches run now per agency; map grids run now obeys it`.

### Task 3: Magnet is a regular agency

**Files:**
- Modify: `src/lib/agencies/features.ts` (l.15, l.21-22, l.59, l.70), `src/lib/agencies/constants.ts` (remove `NO_HOUSE_EXEMPTION`, l.98)
- Modify: `src/actions/agencies.ts:198` (drop the HOUSE branch of `setAgencyFeatures`)
- Modify: `src/components/admin/agencies/AgencyFeatures.tsx` (l.93-94, 127, 151), `src/components/admin/agencies/AgencyDetail.tsx` (`isHouse` at l.245/254, 351, 603, 624, 802, 847, 866, 963)
- Create: `prisma/migrations/20261221000000_magnet_regular_agency/migration.sql`
- Modify: `docs/superpowers/specs/2026-12-09-agency-workspace-tools-design.md` §5.3 (four automation keys, see Step 3)
- Test: `src/lib/agencies/__tests__/features.test.ts` (existing; update house cases), any test asserting house = everything (`grep -rln "HOUSE\|agency_magnet" src --include=*.test.ts* | xargs grep -l "agencyHasFeature\|featureClientWhere\|scopedFeatures"`)

**Interfaces:**
- Produces: `agencyHasFeature(agency, feature)` = `agency.features.includes(feature)` for every kind; `featureClientWhere(feature)` = `{ agency: { features: { has: feature } } }` for every kind; `scopedFeatures(scope)` returns the agency's list for HOUSE too. `HOUSE_AGENCY_ID` keeps its other meanings.

- [ ] **Step 1: Update/add tests:**
  - `agencyHasFeature({kind:"HOUSE", features:[]}, "tool:gbp")` is false; with `["tool:gbp"]` true.
  - `featureClientWhere includes Magnet clients once the key is stored`: the where for `automation:blog-social` equals `{ agency: { features: { has: "automation:blog-social" } } }` with no `kind` branch.
  - `scopedFeatures("agency_magnet")` returns Magnet's stored list (not null).
  - `setAgencyFeatures(HOUSE_AGENCY_ID, ["tool:gbp"])` stores `["tool:gbp"]`.
- [ ] **Step 2:** Run `npx jest src/lib/agencies src/actions/__tests__` → the new cases FAIL.
- [ ] **Step 3:** Remove the exemption and `NO_HOUSE_EXEMPTION` (fix every importer; `tsc` finds them). Remove the `isHouse` branches so Magnet's agency page renders exactly like any other agency's (Features shows every tool and the Automations column; account cards show the same rows and text). Write `migration.sql` (Write tool):

```sql
UPDATE "Agency"
SET features = ARRAY(
  SELECT DISTINCT f FROM unnest(features || ARRAY[
    'tool:lsa','tool:gbp','tool:content','tool:seo-fixes','tool:photos','tool:video','tool:vault','tool:analytics','tool:tasks',
    'automation:blog-social','automation:seo-autopilot','automation:monthly-highlights','automation:photo-optimization'
  ]) AS f
)
WHERE id = 'agency_magnet';
```

  `tool:map-grids` keeps its stored value; no `run:*` keys. Ruling: all four automation keys in code (`BLOG_AUTOMATION_KEY`, `SEO_AUTOPILOT_KEY`, `HIGHLIGHTS_KEY`, `PHOTO_AUTOMATION_KEY`), not only the two the spec names, because the spec's goal is "nothing Magnet uses turns off". Update spec §5.3 to list the four.
- [ ] **Step 4:** `npx prisma migrate dev` on `platform_dev` applies it; `npx tsc --noEmit`; `npx jest src/lib/agencies src/actions src/components/admin` → PASS.
- [ ] **Step 5:** Commit `feat(agency): magnet is a regular agency; features migrated, house exemption removed`.

### Task 4: Portal navigation model

**Files:**
- Modify: `src/components/portal/portal-nav.ts`
- Create: `src/components/portal/portal-tool-pages.ts`
- Test: `src/components/portal/__tests__/portal-sidebar.test.ts`, `src/app/(portal)/portal/__tests__/layout-team.test.ts` (l.50 caller)

**Interfaces:**
- Produces: `PORTAL_TOOL_PAGES: readonly { feature: ToolFeature; title: string; href: string; icon: LucideIcon }[]` — **empty in this plan**; the tool-pages plan appends Business Profile `/portal/tools/gbp`, Local Services Ads `/portal/tools/lsa`, Content `/portal/tools/content`, SEO Fixes `/portal/tools/seo-fixes`, Map grids `/portal/tools/map-grids` as each page ships. Ruling: no links to pages that don't exist yet.
- Produces: `type PortalNav = { main: PortalNavItem[]; tools: PortalNavItem[]; settings: PortalNavItem; allAgencies: boolean }`; `portalNav(opts: { features: string[]; viewer: "agency" | "team"; tasks: boolean; toolPages?: typeof PORTAL_TOOL_PAGES }): PortalNav`. `main` = Clients `/portal`, Projects `/portal/projects` when `tasks`, Analytics `/portal/analytics`; `tools` = `toolPages` (default `PORTAL_TOOL_PAGES`) filtered by `features.includes(p.feature)`; `settings` = Settings `/portal/settings` for both viewers; `allAgencies` = `viewer === "team"`. No Accounts item. `isPortalNavActive` unchanged.

- [ ] **Step 1: Write the failing tests:** agency viewer gets Settings and no `allAgencies`; team viewer gets `allAgencies: true`; no item has href `/portal/accounts`; with a `toolPages` fixture of gbp + lsa and features `["tool:gbp"]`, `tools` is only gbp; empty features → `tools` empty.
- [ ] **Step 2:** `npx jest src/components/portal` → FAIL.
- [ ] **Step 3:** Implement; update callers to the new signature (the sidebar is rewired fully in Task 5; keep it compiling here).
- [ ] **Step 4:** `npx jest src/components/portal "src/app/(portal)"` and `npx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `feat(portal): one nav model for team and agency, tool pages registry`.

### Task 5: Sidebar header switcher, All agencies, remove PortalTeamBar

**Files:**
- Modify: `src/components/portal/PortalSidebar.tsx`
- Modify: `src/app/(portal)/portal/layout.tsx` (l.40 bar mount, l.47 sidebar mount)
- Delete: `src/components/portal/PortalTeamBar.tsx` (and its tests if any)
- Modify: `src/components/shared/AgencySwitcher.tsx` only if a `variant` is needed for the sidebar header (reuse `variant="sidebar"`)
- Test: `src/app/(portal)/portal/__tests__/layout-team.test.ts`, `src/components/portal/__tests__/portal-sidebar.test.ts`

**Interfaces:**
- Consumes: Task 4 `portalNav`, `PortalNav`.
- Produces: `PortalSidebar` props `{ brandName: string; logoUrl: string | null; showSignOut: boolean; nav: PortalNav; team?: { agencies: SwitcherAgency[]; currentAgencyId: string } }`.

- [ ] **Step 1: Write the failing tests:** layout for a team viewer renders no `PortalTeamBar` and passes `team.agencies` + `currentAgencyId` to the sidebar; for an agency viewer `team` is undefined; the sidebar renders "All agencies" only when `nav.allAgencies`, and clicking it calls `setAgencyScope(null)` then routes to `/admin/agencies`; the header shows `AgencySwitcher` plus the label "Team view" for the team and brand name + logo (no switcher) for the agency; the Tools heading renders only when `nav.tools.length > 0`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Layout builds `nav` with `portalNav({ features: agency.features, viewer: me.viewer, tasks: tasksOn })` (load features with the brand). The Tools / Health / Projects / Settings bar links go entirely.
- [ ] **Step 4:** Tests + `npx tsc --noEmit` → PASS. Browser check: team viewer and canary agency user, desktop and mobile drawer, light and dark.
- [ ] **Step 5:** Commit `feat(portal): switcher in the sidebar header, all agencies link, team bar removed`.

### Task 6: Settings tabs (team viewer)

**Files:**
- Create: `src/lib/portal/settings-tabs.ts`
- Create: `src/components/portal/settings/SettingsTabs.tsx`
- Modify: `src/app/(portal)/portal/settings/page.tsx`
- Modify: `src/app/(portal)/portal/accounts/page.tsx` → `redirect("/portal/settings?tab=accounts")`
- Test: `src/lib/portal/__tests__/settings-tabs.test.ts`, `src/app/(portal)/portal/__tests__/settings-page.test.ts` (new)

**Interfaces:**
- Produces: `SETTINGS_TABS = ["general","accounts","team","playbook","intake","features"] as const`; `type SettingsTab`; labels General, Connected accounts, Team, Playbook, Intake form, Plan & features; `pickSettingsTab(raw: string | undefined): SettingsTab` (junk → `general`); `settingsTabHref(tab: SettingsTab, focus?: string): string` → `/portal/settings?tab=<tab>[&focus=<focus>]`.

- [ ] **Step 1: Write the failing tests:** `pickSettingsTab("bogus")` → `general`; `settingsTabHref("accounts","GOOGLE_GBP")` → `/portal/settings?tab=accounts&focus=GOOGLE_GBP`; the page for a team ADMIN renders each tab's existing component (General → `AgencySettings`, Connected accounts → `AgencyHeader` + `AgencyAccounts`, Playbook → `AgencyPlaybookCard`, Intake → `AgencyIntakeSection`, Plan & features → `AgencyFeatures`, Team → placeholder until Task 9) and loads only the selected tab's data; `/portal/accounts` redirects.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. The page still `notFound()`s agency viewers and team MEMBERs in this task (Task 7 opens it); `internal name` and delete stay in General for the team only.
- [ ] **Step 4:** Tests → PASS; browser check team ADMIN, each tab, light and dark.
- [ ] **Step 5:** Commit `feat(portal): settings tabs; accounts moves into settings`.

### Task 7: Agency users read and edit their own settings

**Files:**
- Create: `src/lib/agencies/settings-writes.ts` (shared helpers extracted from `updateAgency` in `src/actions/agencies.ts`, `updateAgencyPlaybook` in `src/actions/agency-playbook.ts`, `rotateAgencyIntakeLink` / `setAgencyIntakeOfferings` in `src/actions/intake.ts`)
- Create: `src/actions/portal-agency-settings.ts`
- Modify: the three team actions above to call the helpers
- Modify: `src/app/(portal)/portal/settings/page.tsx`, `AgencySettings`, `AgencyPlaybookCard`, `IntakeLinkCard`, `AgencyFeatures` (add `host: "team" | "portal"` prop)
- Modify: `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/actions/__tests__/portal-agency-settings.test.ts` (new)

**Interfaces:**
- Produces (lib): `updateAgencyBrandFields(agencyId: string, input: { brandName?: string; logoUrl?: string | null; accentColor?: string | null; reportEmail?: string | null; replyToEmail?: string | null }): Promise<Result>`; `saveAgencyPlaybook(agencyId: string, input: AgencyPlaybookInput, actorUserId: string): Promise<Result>`; `rotateIntakeLink(agencyId: string)`, `setIntakeOfferings(agencyId: string, offerings: string[])` (keep the existing return types).
- Produces (actions, all `"use server"`, agency id from `requirePortalWrite().me.agencyId`, input stripped by a zod schema to the listed fields): `updatePortalAgencySettings(input)`, `updatePortalAgencyPlaybook(input)`, `rotatePortalIntakeLink()`, `setPortalIntakeOfferings(offerings)`.
- Produces: the settings page admits agency viewers and team MEMBERs (read-only); tabs for agency viewers: General (brand fields only, no internal name, no delete), Connected accounts (read-only until Task 11), Team, Playbook, Intake form, Plan & features read-only.

- [ ] **Step 1: Write the failing tests:**
  - agency user `updatePortalAgencySettings({ brandName:"New", name:"Hacked", agencyId:"agA" })` updates agency B's `brandName` only (`name` and `agencyId` ignored);
  - team MEMBER → `TEAM_READ_ONLY`;
  - changing `replyToEmail` goes through the helper (team `updateAgency` and portal action both call `updateAgencyBrandFields`, asserted with a jest spy);
  - Plan & features for an agency viewer renders no switches, and an off tool reads "Contact your account manager to add this"; a tool that is on but needs a missing connection shows its reason and a **Connect** link to `settingsTabHref("accounts", <service>)`;
  - all four new actions are in the write-guard list.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Disconnect-like risky edits (reply-to email change) ask for confirmation in the UI.
- [ ] **Step 4:** Tests + `npx tsc --noEmit` → PASS. Browser: canary agency user (sign in with the code printed in the dev log), each tab, light and dark.
- [ ] **Step 5:** Commit `feat(portal): agencies edit their own general, playbook and intake settings`.

### Task 8: Agency invites: model, lib and sign-in by invite link

**Files:**
- Modify: `prisma/schema.prisma` (new model `AgencyInvite`)
- Create: `prisma/migrations/20261221010000_agency_invites/migration.sql`
- Modify: `src/lib/tenant/model-paths.ts` (`PLATFORM_ONLY_MODELS` += `AgencyInvite`)
- Create: `src/lib/agencies/invites.ts`
- Modify: `src/lib/auth.ts` (new credentials provider `id: "agency-invite"`)
- Create: `src/app/join/[token]/page.tsx`, `src/app/join/[token]/JoinButton.tsx`
- Modify: `src/proxy.ts` (allow `/join/*` signed out; `no-store`, `X-Robots-Tag: noindex`)
- Test: `src/lib/agencies/__tests__/invites.test.ts`, `src/lib/__tests__/auth-agency-invite.test.ts`, `src/app/join/__tests__/join-page.test.ts`

**Interfaces:**
- Model: `AgencyInvite { id String @id @default(cuid()); agencyId String (FK Agency, onDelete Cascade); userId String (FK User, onDelete Cascade); tokenHash String @unique; createdById String; expiresAt DateTime; usedAt DateTime?; cancelledAt DateTime?; createdAt DateTime @default(now()); @@index([agencyId]); @@index([userId]) }`.
- Produces (lib): `INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000`; `inviteUrl(token: string): string` → `${NEXT_PUBLIC_APP_URL}/join/${token}`;
  `createAgencyInvite(agencyId: string, input: { email: string; name: string }, createdById: string): Promise<{ ok: true; url: string; userId: string } | { ok: false; error: string }>` — in one transaction: lower-cases the email; refuses a team user or CLIENT ("This address is already used on the platform."), an AGENCY user of another agency (same message), an active user of this agency ("Already on your team."); creates an inactive `User { role: "AGENCY", agencyId, agencyRole: "STAFF", isActive: false }` or reuses this agency's removed user (reactivated only on accept); cancels the user's open invites; stores `sha256(token)` (reuse `hashSignInToken` from `src/lib/agencies/sign-in-links.ts`), token `randomBytes(24).toString("base64url")`;
  `resendAgencyInvite(agencyId, userId, createdById)` → same return as create; `cancelAgencyInvite(agencyId, inviteId)`;
  `claimAgencyInvite(token: string, now = Date.now()): Promise<{ userId: string; agencyId: string } | null>` — atomic `updateMany` on open + unexpired (pattern of `claimSignInLink`), then sets the user `isActive: true`, in one transaction;
  `findOpenInvite(token: string)`: `{ agencyName: string } | null` (brand name for the join page; no claim);
  `removeAgencyUser(agencyId, userId, actorUserId): Promise<Result>` — sets `isActive: false`, cancels open invites; refuses removing the last active user of the agency ("You can't remove the last person on this team."); a user may remove others but not themselves when last;
  `listAgencyUsers(agencyId)`: `{ id, name, email, status: "ACTIVE" | "INVITED" | "REMOVED", lastSignInAt: Date | null }[]` (status from `isActive` and an open invite; `lastSignInAt` = newest consumed `EmailVerificationCode.consumedAt` for the email or the claimed invite's `usedAt`, whichever is newer; no schema field added).
- Produces (auth): `authorizeAgencyInvite(credentials: { token?: unknown }): Promise<User-shaped | null>` exported for tests; provider `Credentials({ id: "agency-invite", credentials: { token: {} }, authorize: authorizeAgencyInvite })` returning the same shape as `authorizeEmailCode` for AGENCY users.
- Join page: GET renders "Join <agency brand name>" and a **Join** button (or "This invite is no longer active." with no names); the button calls `signIn("agency-invite", { token, redirectTo: "/portal" })`. The page never claims.

- [ ] **Step 1: Write the failing tests:**
  - `invites.test.ts`: create refuses a team address, a CLIENT, another agency's user; refuses an active member of the same agency; `re-invite of a removed user of the same agency reactivates` (after claim, `isActive` true, same user id); resend cancels the previous invite (old token claim → null); claim twice → second null; claim after `expiresAt` → null; `removeAgencyUser` refuses the last active user; `removed user: agencyAuth returns null` (with a mocked session for that user after removal).
  - `auth-agency-invite.test.ts`: valid token → returns `{ role:"AGENCY", agencyId, agencyRole }`; used token → null; garbage → null.
  - `join-page.test.ts`: `GET /join/[token] does not claim` (render calls `findOpenInvite`, never `claimAgencyInvite`); unknown token shows "This invite is no longer active." and no agency name.
- [ ] **Step 2:** Run the three files → FAIL.
- [ ] **Step 3:** Schema + migration (Write tool), lib, provider, page, proxy. `prisma migrate dev` on `platform_dev`.
- [ ] **Step 4:** Tests + `npx tsc --noEmit` + `npx jest src/lib/tenant` (model registry test) → PASS.
- [ ] **Step 5:** Commit `feat(agency): single-use invite links that sign agency users in`.

### Task 9: Settings → Team tab

**Files:**
- Create: `src/actions/portal-agency-users.ts`
- Create: `src/components/portal/settings/AgencyTeamTab.tsx`
- Create: `src/emails/agency-invite.tsx` (or the repo's email template folder; match `src/emails/*` naming)
- Modify: `src/app/(portal)/portal/settings/page.tsx` (Team tab)
- Modify: `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/actions/__tests__/portal-agency-users.test.ts`

**Interfaces:**
- Consumes: Task 8 lib.
- Produces (actions; agency id from the session): `listPortalAgencyUsers()` (read, `portalAuth()`); `invitePortalAgencyUser(input: { email: string; name: string })` → `{ ok: true; url: string } | { ok: false; error: string }`; `emailPortalAgencyInvite(userId: string)` → first checks the send would be allowed (`outboundAllowed` for email to that address; blocked → return the safe-mode message and touch no invite, so a copied link stays valid), then creates a fresh invite (resend semantics) and sends it with `sendEmail` from the grey sender in the platform's name with the agency's brand, `kind: "requested"`, team-mail context (agency users get team email); `resendPortalAgencyInvite(userId)` → link; `cancelPortalAgencyInvite(inviteId)`; `removePortalAgencyUser(userId)`. Every write: `requirePortalWrite()`, then the target user/invite must belong to `me.agencyId` (another agency's id → "Forbidden").
- UI: list (name, email, Active / Invited / Removed, last sign-in), Invite form → shows the link once with Copy and "Email invite"; Resend, Cancel, Remove (confirm dialog).

- [ ] **Step 1: Write the failing tests:** agency B's `removePortalAgencyUser(<agency A user id>)` → "Forbidden"; `cancelPortalAgencyInvite(<agency A invite>)` → "Forbidden"; team MEMBER invite → `TEAM_READ_ONLY`; `emailPortalAgencyInvite` with `OUTBOUND_MODE=off` returns the safe-mode message and the previously copied invite still claims; the invite email body contains the agency brand name and not "Magnet", "MagnetOS" or the grey address; all actions in the write-guard list.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests → PASS. Browser: team ADMIN invites a user for the canary agency, copies the link, opens it in a private window, joins, lands on `/portal`.
- [ ] **Step 5:** Commit `feat(portal): agencies invite and remove their own users`.

### Task 10: Connect routes accept the agency's own session

**Files:**
- Modify: `src/app/api/integrations/google/connect/route.ts`
- Modify: `src/app/api/integrations/google/oauth/callback/route.ts` (agency-service branch ~l.240-272)
- Modify: `src/app/api/integrations/meta/agency/connect/route.ts` and the Meta callback's agency branch (`src/app/api/integrations/meta/oauth/callback/route.ts`)
- Modify: `src/lib/agencies/google-oauth.ts` (state gains `host?: "portal" | "admin"`)
- Test: `src/app/api/integrations/google/__tests__/connect-agency-session.test.ts`, `.../oauth/__tests__/callback-agency-portal.test.ts`, `src/app/api/integrations/meta/__tests__/agency-connect-portal.test.ts`

**Interfaces:**
- Produces: `resolveConnectActor(req: Request): Promise<{ kind: "agency"; userId: string; agencyId: string } | { kind: "team"; userId: string; agencyId: string } | null>` in `src/lib/agencies/connect-actor.ts` — agency session → `agencyAuth()`'s agency (query `agencyId` ignored); team session → today's rules (`auth()`, team role, `agencyId` from the query) — and also team viewers coming from the portal, who pass `host=portal`.
- State: `signAgencyGoogleState({ agencyId, service, userId, managerCustomerId?, host })`; callback with `host: "portal"` checks `agencyAuth()` (agency user) or `portalAuth()` (team viewer with canWrite) and requires `me.userId === state.userId && me.agencyId === state.agencyId`; success/failure redirect to `/portal/settings?tab=accounts&google=<result>`; `host: "admin"` keeps today's redirect. All existing guards stay (mailbox uniqueness, `missingScopes`, no replacing a CONNECTED login, `oauthClientFor`).

- [ ] **Step 1: Write the failing tests:** agency user with `?agencyId=<agency A>` → state carries agency B (their own); `callback refuses when the session agency differs from state` (team viewer switched agency: `portalAuth().agencyId` ≠ `state.agencyId` → refused, nothing saved); agency session callback saves for its own agency and redirects to the settings tab; CLIENT session → 403; Meta connect from an agency session uses the session's agency.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests + `npx jest src/app/api/integrations` → PASS.
- [ ] **Step 5:** Commit `feat(agency): agencies start google and facebook connects from their own session`.

### Task 11: Connected accounts tab for agencies

**Files:**
- Create: `src/lib/agencies/account-writes.ts` (extract the bodies of `saveCallrailConnection`, `saveWhatsappConnection`, `disconnectAgencyService` from `src/actions/agencies.ts`)
- Create: `src/actions/portal-agency-accounts.ts`
- Modify: `src/actions/agencies.ts` (team actions call the helpers)
- Modify: `src/components/admin/agencies/AgencyDetail.tsx` (`AgencyAccounts`, `ServiceCard`, `ReportingLoginRow` get `host: "team" | "portal"`; connect links add `host=portal` when rendered in the portal)
- Modify: `src/app/(portal)/portal/settings/page.tsx` (accounts tab for agency viewers)
- Modify: the portal Clients page header (one line when a login is BROKEN)
- Modify: `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/actions/__tests__/portal-agency-accounts.test.ts`, `src/components/admin/agencies/__tests__/agency-accounts-portal.test.tsx`

**Interfaces:**
- Consumes: Task 10 connect routes, `startReportingLogin(agencyId, "portal")` (already portal-capable).
- Produces (lib): `saveCallrail(agencyId: string, apiKey: string): Promise<Result>`, `saveWhatsapp(agencyId: string, token: string): Promise<Result>`, `disconnectService(agencyId: string, service: AgencyService): Promise<Result>`.
- Produces (actions; agency id from the session): `savePortalCallrail(apiKey)`, `savePortalWhatsapp(token)`, `disconnectPortalService(service)` (refuses `LSA_PORTAL` for agency viewers — team-only).
- Portal mode hides: LSA portal session, Get sign-in link (agency and reporting), WhatsApp mode control (shown read-only), raw errors; a grey-account service shows "Managed by your account manager" (no address); BROKEN shows **Reconnect**; `?focus=<service>` scrolls to and highlights that row. Clients page shows "Your <service> login needs reconnecting" linking to `settingsTabHref("accounts", service)` when any own connection is BROKEN.

- [ ] **Step 1: Write the failing tests:** agency B `disconnectPortalService("GOOGLE_GBP")` disconnects agency B only (helper called with `"agB"`); `disconnectPortalService("LSA_PORTAL")` as agency → refused; team MEMBER → `TEAM_READ_ONLY`; portal render with a grey Gmail row shows "Managed by your account manager" and no element contains the grey address; portal render shows no "Get sign-in link"; team render unchanged (snapshot of the team rows' labels); actions in the write-guard list.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Disconnect asks for confirmation.
- [ ] **Step 4:** Tests + `npx tsc --noEmit` + `npm run lint` → PASS. Browser: canary agency user connects nothing real (OUTBOUND_MODE off; Google consent may be opened and cancelled), sees each row, light and dark; team ADMIN in the portal sees team-only controls.
- [ ] **Step 5:** Update `.claude/rules/agency-workspace.md` and `.claude/rules/white-label.md` (navigation, settings tabs, Run now keys, Magnet regular, invites, agency connects) keeping each under 40,000 characters; commit `feat(portal): agencies manage their own connected accounts` with the docs.
