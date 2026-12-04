# Agency workspace, one-pass onboarding, client report page, Agency SEO look — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give reporting.ceo the agencyseo.ai look, an agency Clients view, an Add-clients flow (connect a Google login → match → create and link), and a view-only, agency-branded client report page.

**Architecture:**
- **Shared screens, two hosts.** Agency screens are shared React components fed by `src/lib/agency-workspace/*` functions that read through `tenantDb(agencyId)`.
  - They're mounted in the portal (`portalAuth()`; writes go through `requirePortalWrite()`) and on the team agency page (`requireAdminOrManager()`).
- **Reporting logins.** Extra agency Google logins live in a new `AgencyGoogleLogin` model. A data source that names one (`ClientDataSource.agencyLoginId`) resolves to exactly that login inside the existing resolver.
- **Report page.** The client report is a public `/r/[token]` route. It resolves the client from a hashed `ClientReportLink` row.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + PostgreSQL, Tailwind 4 tokens in `src/app/globals.css`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-04-agency-workspace-and-brand-design.md` (approved by Jom 2026-12-04). Read it before each task; it is the authority.

**Branch:** `feat/agency-workspace`, cut from local `staging`. Commit per task; never push without Jom's approval.

## Global Constraints

**Commands and data**
- Run `npm`/`npx prisma`/`npm test` only while `.env` points at `platform_dev` (shadow `platform_shadow`) with `OUTBOUND_MODE=off`. Check with `grep -E "^(DATABASE_URL|OUTBOUND_MODE)=" .env` before the first command of each task.
- Write `migration.sql` files with the Write tool, never PowerShell `Set-Content`.
- Never connect to MagnetOS's database or the magnet analytics database.

**Tenancy and writes**
- Portal code reaches the database only through `tenantDb(agencyId)`, never `@/lib/prisma`.
- Every new Prisma model goes in `TENANT_MODELS` or `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`).
- Data-source ids are written only through `addClientDataSourceId` / `syncClientDataSourceIds` (`src/lib/platform/data-source-ids.ts`). There is one owner per `(service, externalId)`.
- There is one login resolver (`pickLogin` in `src/lib/platform/client-login.ts`). Extend it; don't copy it.

**Look**
- Brand red `#F40300` → `#A80000`, used for actions, the active-nav marker and counts that need action. Never on client-facing pages.
- Fonts come via `next/font/local` from `src/app/fonts/`, never `next/font/google`.
- Use semantic Tailwind tokens only (`bg-card`, `text-foreground`, `border-border`, …), with no hex values in components except the client report's agency accent.
- Light and dark mode both work. `<main className="app-canvas">` stays the only scroll container.

**Client-facing pages and copy**
- Client-facing pages (`/r/[token]`, `/client-login`) show no "Reporting CEO", "Agency SEO", "Magnet", "MagnetOS" or `info@team.marketing`.
- Missing numbers show "—" with the reason. Never 0.
- Copy is sentence case with plain verbs, and no all-caps labels.

**Commits**
- Lowercase prefixes (`feat(scope):`, `fix:`, `design:`).
- Trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Stage specific files only.

## Review Focus

1. **A website value from a sheet in an odd form** (`www.x.com`, `X.com/`, `http://x.com/page`, blank) must still match `sc-domain:x.com`, `https://www.x.com/`, a GA4 stream URI and a GBP `websiteUri`. Blank never matches anything. *Test in Task 8.*
2. **Two clients of one agency with the same website** (Ariadne Berrios Las Vegas / Puerto Rico) must make the match "Not sure" with both candidates offered, never auto-ticked to one. *Test in Task 8.*
3. **Re-running Create and link** after a partial failure, or double-clicking, must not create duplicate clients or move an id to another client. *Test in Task 9.*
4. **A report month with no data at all** (new client) must render the header and "No data for this month yet", with no empty cards and no zeros. *Test in Task 12.*
5. **An agency reporting login revoked by Google** must mark that login BROKEN, fail the clients that name it with "broken", and never fall back to the grey account. *Test in Task 6.*

---

### Task 1: Agency SEO look (tokens, Outfit, docs)

**Files:**
- Create: `src/app/fonts/outfit-latin-wght-normal.woff2`
- Create: `src/app/fonts/licenses/Outfit-OFL.txt`
- Modify: `src/app/fonts/README.md`
- Modify: `src/app/layout.tsx:9-61`
- Modify: `src/app/globals.css` (the `@theme inline` font vars, `:root` lines ~51-103, `.dark` lines ~104-160, and the hex `.dark` block ~784-860 that pins `#18cfe3`)
- Modify: `docs/ui-patterns.md` §0
- Test: `src/app/__tests__/brand-tokens.test.ts`

**Interfaces:**
- Produces: CSS variables `--primary` (red), `--primary-gradient` (`linear-gradient(90deg,#F40300,#A80000)`), `--sidebar` (ink `#141416`), `--good`, `--warn`, `--bad` plus `--good-soft`, `--warn-soft` and `--bad-soft`, `--chart-rank-1..4` (`#3E6E12`, `#6FA22C`, `#B6D36B`, `#E3EDC4`), `--font-sans` = Outfit. Later tasks use these by name through Tailwind (`bg-[var(--good-soft)]` is fine where no utility exists).

- [ ] **Step 1: Get the font.**
  - Run `npm pack @fontsource-variable/outfit` in the scratchpad, unpack it, and copy `files/outfit-latin-wght-normal.woff2` and `LICENSE` into the paths above.
  - Delete the tarball. Don't add a dependency.
  - Add a README line naming the source package and version.

- [ ] **Step 2: Write the failing test** `brand-tokens.test.ts`:

```ts
const css = fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8");
const layout = fs.readFileSync(path.join(SRC, "app/layout.tsx"), "utf8");
it("uses the Agency SEO red as primary in light and dark", () => {
  expect(css).toMatch(/:root\s*{[^}]*--primary:\s*#f40300/i);
  expect(css).toMatch(/\.dark\s*{[^}]*--primary:\s*#f40300/i);
});
it("no longer pins the MagnetOS cyan", () => expect(css).not.toMatch(/#18cfe3/i));
it("loads Outfit locally", () => {
  expect(layout).toMatch(/outfit-latin-wght-normal\.woff2/);
  expect(layout).not.toMatch(/next\/font\/google/);
});
```

- [ ] **Step 3: Run it.** `npx jest src/app/__tests__/brand-tokens.test.ts`. Expected: FAIL.

- [ ] **Step 4: Implement the tokens.**
  - Use the spec §5.1 token table for values: light canvas `#F2F2F4`, card `#FFFFFF`, line `#E3E3E8`; dark canvas `#0F0F11`, card `#1A1A1E`, line `#2C2C33`. The sidebar is ink `#141416` in both modes.
  - Card radius goes in the `--radius` token as 16px. Inputs are 10px. Buttons and status pills are fully rounded.
  - Replace the `.dark` hex block's teal mappings with the new values; keep its structure.
  - In `layout.tsx`, replace Plus Jakarta as `--font-brand` with Outfit (`weight: "100 900"`). Keep Geist Mono for code only.
  - Remove the `--font-serif` uses only if nothing references them (grep first). Otherwise keep them.
  - Rewrite `docs/ui-patterns.md` §0 to describe the new look in under 40 lines.

- [ ] **Step 5: Run the test, `npx tsc --noEmit` and `npm run lint`.** Expected: PASS and clean.

- [ ] **Step 6: Visual check.**
  - Start the `dev` preview and look at `/health`, `/admin/agencies`, `/portal` (via Preview as agency) and `/login`, in light and dark.
  - Fix any page where text loses contrast against the new canvas.
  - Take screenshots of both modes for the final report.

- [ ] **Step 7: Commit.** `design: agency seo look (outfit, red primary, ink sidebar)`

---

### Task 2: Schema for the workspace

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_agency_workspace/migration.sql` (generated by `npx prisma migrate dev --name agency_workspace`; check the SQL before committing)
- Modify: `src/lib/tenant/model-paths.ts:115-140`
- Test: `src/lib/tenant/__tests__/model-paths.test.ts` (the existing every-model-classified test must pass)

**Interfaces — produces these Prisma fields and models exactly:**
- `ClientAccount.reportDay Int?`
- `Agency.accentColor String?`
- `ClientDataSource.agencyLoginId String?`, a relation to `AgencyGoogleLogin`, `onDelete: SetNull`.
- `model AgencyGoogleLogin`:
  - `id String @id @default(cuid())`, `agencyId` (relation, Cascade), `accountEmail String`, `scopes String[]`, `secretsEnc String @db.Text`, `oauthClientId String?`, `status String @default("CONNECTED")`, `lastError String?`, `createdAt`, `updatedAt`.
  - Back-relation `dataSources ClientDataSource[]`.
  - `@@unique([agencyId, accountEmail])`.
  - Goes in `PLATFORM_ONLY_MODELS`.
- `model ClientReportLink`:
  - `id`, `clientAccountId` (relation, Cascade), `agencyId String`, `tokenHash String @unique`, `createdById String`, `createdAt`, `expiresAt DateTime?`, `revokedAt DateTime?`.
  - `@@index([clientAccountId])`.
  - Goes in `PLATFORM_ONLY_MODELS`.
- `model ClientReportNote`:
  - `id`, `clientAccountId` (relation, Cascade), `month String` (`YYYY-MM`), `body String @db.Text`, `authorId String`, `createdAt`.
  - `@@index([clientAccountId, month])`.
  - Goes in `TENANT_MODELS`, following the existing client-scoped spec shape (path via `clientAccount.agencyId`).

- [ ] **Step 1: Run `npx jest src/lib/tenant/__tests__/model-paths.test.ts` after editing only the schema.** Expected: FAIL, because the new models are unclassified.
- [ ] **Step 2: Classify the models in `model-paths.ts`.**
- [ ] **Step 3: Run `npx prisma migrate dev --name agency_workspace`, then `npx prisma generate`.** Read the SQL: it should only add columns, tables and indexes, with no drops.
- [ ] **Step 4: Run the model-paths test and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(db): report day, agency accent, reporting logins, report links and notes`

---

### Task 3: Agency accent, client reporting day, import backfill

**Files:**
- Modify: `src/actions/agencies.ts` (`updateAgency` patch accepts `accentColor`)
- Modify: `src/components/admin/agencies/AgencyDetail.tsx` (an "Accent colour" field in Agency details)
- Modify: `src/actions/clients.ts` (`clientAccountCreateSchema` / the patch schema accept `reportDay`)
- Modify: `src/components/analytics/clients/ClientEditSheet.tsx` (a "Reporting day" number field)
- Modify: `scripts/import-client-batch.ts` (writes `reportDay`)
- Create: `scripts/backfill-report-day.ts`
- Test: `src/actions/__tests__/agency-accent.test.ts`, `src/lib/clients/__tests__/report-day.test.ts`

**Interfaces:**
- Produces:
  - `parseAccentColor(v: unknown): string | null` in `src/lib/agencies/accent.ts`. It accepts `#RGB` / `#RRGGBB` (case-insensitive) and returns lower-case `#rrggbb`. Empty input returns null. Anything else throws `Error("Accent colour must be a hex colour like #0f6e6a")`.
  - `parseReportDay(v: unknown): number | null` in `src/lib/clients/report-day.ts`. Integers 1–31 pass, empty is null, anything else throws.

- [ ] **Step 1: Write the failing tests.**

```ts
expect(parseAccentColor("#0F6E6A")).toBe("#0f6e6a");
expect(parseAccentColor("#abc")).toBe("#aabbcc");
expect(parseAccentColor("")).toBeNull();
expect(() => parseAccentColor("teal")).toThrow("Accent colour must be a hex colour like #0f6e6a");
expect(parseReportDay("18")).toBe(18);
expect(parseReportDay(null)).toBeNull();
expect(() => parseReportDay(0)).toThrow();
expect(() => parseReportDay(32)).toThrow();
```

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Write both parsers and wire them into the actions and forms.
  - The import script adds `reportDay: Number(r.reportDay) || null` on create.
  - `backfill-report-day.ts`:
    - for clients whose `notes` has a line `Reporting day: N` and `reportDay` is null, set `reportDay = N` and remove that line;
    - preview by default, write with `--apply`;
    - refuse unless the database is a `platform_*` database (`assertPlatformDatabase`).

- [ ] **Step 4: Run the tests and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(agencies): accent colour and client reporting day`

---

### Task 4: Agency client board (data)

**Files:**
- Create: `src/lib/agency-workspace/board.ts`
- Test: `src/lib/agency-workspace/__tests__/board.test.ts` (pure), `src/lib/agency-workspace/__tests__/board.integration.test.ts` (follow the pattern of `src/lib/tenant/__tests__/tenant-db.integration.test.ts`)

**Interfaces — produces:**

```ts
export type ServiceKey = "GOOGLE_GBP" | "GOOGLE_GSC" | "GOOGLE_GA" | "GOOGLE_ADS";
export type CellState = "linked" | "not_linked" | "connect_login" | "pick_site" | "not_used";
export type BoardRow = {
  clientAccountId: string; businessName: string; website: string | null;
  cells: Record<ServiceKey, CellState>; setup: "full" | "partial" | "none";
  searchClicks30d: number | null; nextReport: string | null; // ISO date
};
export type NeedsYou = { clientAccountId: string | null; text: string; action: "connect_login" | "pick_site" | "link" | "review_reports" };
export type AgencyBoard = { rows: BoardRow[]; counts: { full: number; partial: number; none: number }; needsYou: NeedsYou[]; reportsDue7d: number };
export function nextReportDate(reportDay: number | null, today: Date): string | null;
export function cellState(input: { unused: boolean; hasActiveId: boolean; released: boolean; loginOk: boolean | null; service: ServiceKey }): CellState;
export async function getAgencyBoard(agencyId: string, today?: Date): Promise<AgencyBoard>;
```

**Rules (spec §5.2):**
- `setup` is computed over GBP, GSC and GA only. `not_used` counts as done. If all three are done it's `full`; if none are linked it's `none`; otherwise `partial`.
- Ads with no id is `not_used`.
- `loginOk` comes from `checkClientLogins(clientAccountIds, service)` in `client-login.ts` (the existing bulk check, one call per service). Reuse it; don't add another. Task 6 makes it honour `agencyLoginId`.
- `searchClicks30d` comes from `getPortalAnalyticsHome(agencyId, "30d").headlines[clientId].gscClicks`. If analytics is unavailable it's null.
- `needsYou`:
  - at most 5 client items, with `connect_login` before `pick_site` before `link`;
  - plus one `review_reports` item when `reportsDue7d > 0`.

- [ ] **Step 1: Write failing pure tests.**

```ts
expect(nextReportDate(18, new Date("2026-12-04"))).toBe("2026-12-18");
expect(nextReportDate(2, new Date("2026-12-04"))).toBe("2027-01-02");
expect(nextReportDate(31, new Date("2027-02-10"))).toBe("2027-02-28");
expect(nextReportDate(4, new Date("2026-12-04"))).toBe("2026-12-04");
expect(nextReportDate(null, new Date())).toBeNull();
expect(cellState({ unused: true, hasActiveId: false, released: false, loginOk: null, service: "GOOGLE_GBP" })).toBe("not_used");
expect(cellState({ unused: false, hasActiveId: false, released: false, loginOk: null, service: "GOOGLE_ADS" })).toBe("not_used");
expect(cellState({ unused: false, hasActiveId: true, released: false, loginOk: false, service: "GOOGLE_GSC" })).toBe("connect_login");
expect(cellState({ unused: false, hasActiveId: false, released: true, loginOk: null, service: "GOOGLE_GSC" })).toBe("pick_site");
expect(cellState({ unused: false, hasActiveId: true, released: false, loginOk: true, service: "GOOGLE_GA" })).toBe("linked");
```

- [ ] **Step 2: Write a failing integration test.** It uses two agencies. `getAgencyBoard(agencyA)` returns only A's clients, and the counts match seeded ids. It must issue no per-client queries: assert the number of Prisma calls stays ≤ 6 for 20 seeded clients, using a query counter on the client's `$on('query')` or a spy on `tenantDb`.

- [ ] **Step 3: Run them.** Expected: FAIL.

- [ ] **Step 4: Implement `getAgencyBoard`** with one `tenantDb(agencyId).clientAccount.findMany` including `dataSources.ids` and `clientConnections`, plus the bulk login check and the analytics headline call.

- [ ] **Step 5: Run the tests.** Expected: PASS.

- [ ] **Step 6: Commit.** `feat(agency-workspace): client board data`

---

### Task 5: Agency Clients view (UI, both hosts)

**Files:**
- Create: `src/components/agency-workspace/ClientBoard.tsx` (server component: setup meter, Needs you, tabs, table)
- Create: `src/components/agency-workspace/StatusPill.tsx`
- Modify: `src/app/(portal)/portal/page.tsx` (render `ClientBoard` in place of today's list; keep `PortalKpiStrip` above it)
- Modify: `src/app/(dashboard)/admin/agencies/[agencyId]/page.tsx` (a Clients section with `ClientBoard`, below `AgencyHealthSummary`)
- Create: `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx`
- Test: `src/components/agency-workspace/__tests__/ClientBoard.test.tsx`

**Interfaces:**
- Consumes: `getAgencyBoard` (Task 4).
- Produces: `<ClientBoard board={AgencyBoard} host="portal" | "team" agencyId={string} />`.
  - Links go to `/portal/clients/[id]` or `/admin/agencies/[agencyId]/clients/[id]`. The team page is new in this task: a server page with `requireAdminOrManager()` showing the client's name, the existing `DataSourcesCard`, and a slot for Task 11's panels.
  - **Add clients** goes to `/portal/add-clients` or `/admin/agencies/[agencyId]/add-clients`.

**Copy (spec §5.2, mockup screen 1):**
- Pills: Linked, Not linked, Connect login, Pick site, Not used.
- Tabs: All n, Needs setup n, Report due n.
- Headings: Setup, Needs you.
- Empty state: "No clients yet" with an **Add clients** button.
- "Waiting for data" when clicks are null.

- [ ] **Step 1: Write failing render tests** (React Testing Library, as other component tests do).
  - The pill text for each `CellState`.
  - "Needs setup" counts rows whose `setup !== "full"`.
  - With `host="team"`, links use `/admin/agencies/a1/add-clients`.
  - With zero rows, it renders "No clients yet".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Tabs filter client-side with `?tab=` search params, so no client JS is needed. Use the `StatusPill` colours via the Task 1 `--good-soft` / `--warn-soft` / `--bad-soft` tokens.
- [ ] **Step 4: Run the tests, `npx tsc --noEmit`, lint, then the visual check.** Check the portal via Preview as agency and the team agency page, in light and dark, against mockup screen 1.
- [ ] **Step 5: Commit.** `feat(agency-workspace): clients view in portal and agency page`

---

### Task 6: Agency reporting logins (connect, store, resolve)

**Files:**
- Create: `src/lib/agency-workspace/reporting-logins.ts`
- Modify: `src/lib/agencies/google-oauth.ts`. Add:
  - `REPORTING_SCOPES` (the union of `CLIENT_SCOPES` for GBP, ADS, GA and GSC, plus `openid email`);
  - `buildReportingLoginAuthUrl(state)`;
  - `signReportingLoginState({ agencyId, userId, host })` / `verifyReportingLoginState(state)`, with their own purpose string `"agency-reporting-login"`.
- Modify: `src/app/api/integrations/google/oauth/callback/route.ts` (a new branch tried before the agency state, like the client-link branch)
- Create: `src/actions/agency-workspace.ts` (`startReportingLogin(agencyId)`)
- Modify: `src/lib/platform/client-login.ts`:
  - `LoginTarget.agencyLoginId?: string | null`;
  - `clientTarget` selects `agencyLoginId`;
  - `pickLogin` uses `[agencyLoginStep]` alone when it's set;
  - `resolveLogin` token branch;
  - credentialKey `AGENCY_LOGIN:<id>`;
  - `checkClientLogin` / `checkClientLogins` treat a data source with `agencyLoginId` like a pinned one: check that login only.
- Test: `src/lib/agency-workspace/__tests__/reporting-logins.test.ts`, `src/lib/platform/__tests__/client-login-agency-login.test.ts`

**Interfaces — produces:**

```ts
// reporting-logins.ts
export type ReportingLogin = { id: string; accountEmail: string; status: "CONNECTED" | "BROKEN" };
export async function listReportingLogins(agencyId: string): Promise<ReportingLogin[]>;
export async function saveReportingLogin(agencyId: string, grant: GoogleGrant): Promise<string>; // upsert on (agencyId, accountEmail), status CONNECTED, scopes = REPORTING_SCOPES
export async function reportingLoginToken(loginId: string): Promise<string>; // refresh via platformGoogleClient(); cache key `agencylogin:${loginId}`; invalid_grant → status BROKEN, lastError, throw ClientLoginError("broken", service, "AGENCY")
// actions/agency-workspace.ts
export async function startReportingLogin(agencyId: string): Promise<{ url: string }>;
```

**Who may start, and how the callback checks:**
- `startReportingLogin`:
  - team ADMIN/MANAGER (`requireAdminOrManager`); or
  - `portalAuth()` with `me.agencyId === agencyId` and not preview (`requirePortalWrite()`).
  - Otherwise it throws `"Forbidden"`.
- The callback re-checks that the signed-in user is the state's `userId`, using `auth()` for team or `agencyAuth()` for agency staff (same agency).
- Then it calls `exchangeGoogleCode` and `saveReportingLogin`.
- It redirects to `host === "portal" ? "/portal/add-clients" : "/admin/agencies/<id>/add-clients"` with `?google=ok|error`.

- [ ] **Step 1: Write failing tests.**
  - A state signed for reporting logins doesn't verify as an agency or client state, and vice versa.
  - `startReportingLogin`:
    - agency B's staff for agency A throws "Forbidden";
    - preview throws;
    - STAFF succeeds;
    - MEMBER throws.
  - The resolver:
    - a data source with `agencyLoginId` set resolves to that login (`kind: "AGENCY"`, `credentialKey: "AGENCY_LOGIN:<id>"`) even when the client has its own `ClientConnection`;
    - a BROKEN named login throws `ClientLoginError` code `"broken"` and never returns GREY;
    - the token refresh returning `invalid_grant` marks the row BROKEN (Review Focus 5);
    - a data source without `agencyLoginId` walks exactly as before (keep the existing resolver tests green).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** as specified. Secrets are encrypted with the same `encryptKey`/`decryptKey` used for `ClientConnection.secretsEnc`.
- [ ] **Step 4: Run the new tests and the whole `src/lib/platform/__tests__` folder.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(agency-workspace): agency reporting logins in the resolver`

---

### Task 7: Agency-level property lister

**Files:**
- Modify: `src/lib/platform/visible-properties.ts`. Export `gbpLocations(login)`, `adsCustomers(login)`, `gaProperties(login)` and `gscSites(login)` (today's internal fetchers; rename only where needed).
  - `gaProperties` adds each property's web stream `defaultUri` (Admin API `properties/{id}/dataStreams`).
  - `gbpLocations` returns `websiteUri`.
- Create: `src/lib/agency-workspace/lister.ts`
- Test: `src/lib/agency-workspace/__tests__/lister.test.ts` (mock `fetch`)

**Interfaces — produces:**

```ts
export type LoginRef = { kind: "reporting"; loginId: string } | { kind: "agency_service"; service: "GOOGLE_GBP" | "GOOGLE_ADS" } | { kind: "grey" };
export type FoundProperty = { service: ServiceKey; externalId: string; label: string; website: string | null; via: LoginRef; viaLabel: string };
export async function listAgencyProperties(agencyId: string): Promise<{ properties: FoundProperty[]; errors: { via: LoginRef; viaLabel: string; message: string }[] }>;
```

**Rules:**
- Reporting logins list all four services.
- The agency's per-service GBP/Ads `AgencyConnection`s list their own service.
- Grey lists all four.
- Ids are normalized with `normalizeExternalId`.
- One login failing goes into `errors` and doesn't stop the others.
- Calls run in parallel per login, capped at 4.

- [ ] **Step 1: Write failing tests with mocked responses.**
  - A reporting login seeing one GBP location (`websiteUri: "https://www.jntdental.com/"`), one GSC site `sc-domain:jntdental.com` and one GA4 property whose stream URI is `https://jntdental.com`. Expect three `FoundProperty` rows with `via.kind === "reporting"`.
  - The GA dataStreams call failing for one property still returns the property with `website: null`.
  - A 403 from GSC lands in `errors` with the login label.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, plus the existing `visible-properties` tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(agency-workspace): list every property an agency login can see`

---

### Task 8: Matcher

**Files:**
- Create: `src/lib/agency-workspace/match.ts`
- Test: `src/lib/agency-workspace/__tests__/match.test.ts`

**Interfaces — produces:**

```ts
export function normalizeDomain(raw: string | null | undefined): string | null; // lower-case; strip scheme, "sc-domain:", "www.", path, query, trailing dot/slash; "" → null
export function normalizeName(raw: string): string; // lower-case, strip punctuation and suffixes llc|inc|pllc|pc|ltd|co
export type Confidence = "website_and_name" | "website" | "name_only" | "new";
export type MatchRow = {
  key: string; // domain or "name:<normalized>"
  businessName: string;
  properties: Partial<Record<ServiceKey, FoundProperty[]>>; // >1 = offer a picker
  client: { id: string; businessName: string } | null;
  candidates: { id: string; businessName: string }[]; // when ambiguous
  confidence: Confidence; ticked: boolean;
  blocked: Partial<Record<ServiceKey, "linked_to_other_client" | "used_by_other_agency">>;
  blockedClientName: Partial<Record<ServiceKey, string>>; // only for same-agency owners
};
export function matchBusinesses(input: {
  properties: FoundProperty[];
  clients: { id: string; businessName: string; website: string | null }[];
  owners: Map<string /* `${service}:${externalId}` */, { clientAccountId: string; agencyId: string; businessName: string }>;
  agencyId: string;
  viewer: "team" | "agency";
}): MatchRow[];
```

**Rules (spec §5.3):**
- Group by `normalizeDomain(website)`. Ads (no website) joins a group by `normalizeName` equality, else it forms its own `name:` group.
- `ticked` is true only for `website_and_name` / `website` with exactly one candidate client.
- `new` and `name_only` are never ticked.
- **Grey property and an agency viewer:** keep the property only when its domain equals a domain of one of `clients`.
- **Owner in another agency:** `used_by_other_agency`, with no name.
- **Owner is another client of the same agency:** `linked_to_other_client` plus the name.
- **Owner is the matched client:** it counts as already linked. It isn't blocked, and it's skipped on create.

- [ ] **Step 1: Write failing tests** (Review Focus 1 and 2 included).

```ts
for (const raw of ["www.JNTdental.com", "https://www.jntdental.com/", "http://jntdental.com/page?x=1", "sc-domain:jntdental.com", "JNTDENTAL.COM."])
  expect(normalizeDomain(raw)).toBe("jntdental.com");
expect(normalizeDomain("")).toBeNull();
expect(normalizeName("J & J Locksmith Services, LLC")).toBe(normalizeName("J&J Locksmith Services"));
// same website for two clients → name_only? no: website match with 2 candidates → not ticked, candidates.length === 2
// client with website null never matches by domain
// grey property for another agency's client domain is absent for viewer "agency", present for viewer "team"
// owner in agency B → blocked.used_by_other_agency, blockedClientName empty
// owner = same client → not blocked, flagged already linked
```

Write each commented case as its own `it(...)` with concrete fixtures.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** (pure; no I/O).
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(agency-workspace): match found properties to clients`

---

### Task 9: Create and link

**Files:**
- Create: `src/lib/agency-workspace/create-and-link.ts`
- Modify: `src/actions/agency-workspace.ts`. Add `loadAddClients(agencyId)` (lister, owners map, matcher; returns `{ rows: MatchRow[]; logins: ReportingLogin[]; errors }`) and `createAndLink(agencyId, selections)`.
- Test: `src/lib/agency-workspace/__tests__/create-and-link.integration.test.ts`

**Interfaces — produces:**

```ts
export type Selection = {
  clientAccountId: string | null;          // null = create new
  newClient?: { businessName: string; website: string | null; reportDay: number | null };
  picks: { service: ServiceKey; externalId: string; via: LoginRef }[];
};
export type CreateAndLinkResult = { created: number; linked: number; skipped: { businessName: string; reason: string }[] };
export async function createAndLinkClients(agencyId: string, actorId: string, selections: Selection[]): Promise<CreateAndLinkResult>;
```

**Rules:**
- `agencyId` comes from the action's auth context, never from `selections`.
- A selection's `clientAccountId` must belong to `agencyId`. Otherwise it's skipped with reason "Not this agency's client".
- **New clients:**
  - the same idempotency key as the import: an existing client with the same agency and case-insensitive name is reused, not duplicated;
  - created through the same path as `createClientAccount` (Vault collection and Drive folder queueing included), minus the magnet sync.
- **Each pick goes through `addClientDataSourceId`.**
  - `DataSourceIdTakenError` goes to `skipped` with the reason "Already linked to another client".
  - An id already on this client counts as linked and is skipped silently.
- **When `via.kind === "reporting"`,** set that service's `ClientDataSource.agencyLoginId = via.loginId`. For `grey` or `agency_service`, leave it null.
- **Who:** the same auth as `startReportingLogin` (Task 6). Preview is refused through `requirePortalWrite()`.
- After a successful batch, `revalidatePath` is called for both hosts' Clients and Add-clients routes.

- [ ] **Step 1: Write failing integration tests.**
  - Two agencies.
  - Creates 1 new client and links 2 ids to an existing one, with the result `{created:1, linked:3}`.
  - **Run the same selections again** (Review Focus 3): the result is `{created:0, linked:0}`, with no new rows.
  - A pick whose id belongs to agency B's client is skipped with "Already linked to another client", and B's row is unchanged.
  - A selection naming agency B's client from agency A is skipped "Not this agency's client".
  - The `reporting` pick sets `agencyLoginId`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Process selections sequentially; each selection is one transaction.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(agency-workspace): create and link clients in one pass`

---

### Task 10: Add clients UI (both hosts) and Add one client

**Files:**
- Create: `src/components/agency-workspace/AddClients.tsx` (client component: login strip, tabs Matched / Already a client / New / Not sure, table with checkboxes and pickers, sticky footer)
- Create: `src/components/agency-workspace/AddOneClient.tsx` (dialog: name, website, reporting day → runs the matcher for that domain → confirm)
- Create: `src/app/(portal)/portal/add-clients/page.tsx`
- Create: `src/app/(dashboard)/admin/agencies/[agencyId]/add-clients/page.tsx`
- Test: `src/components/agency-workspace/__tests__/AddClients.test.tsx`

**Interfaces:**
- Consumes: `loadAddClients`, `createAndLink` and `startReportingLogin` (Tasks 6 and 9).
- `MatchRow` → `Selection` mapping:
  - a ticked row with `client` gives `clientAccountId = client.id`;
  - a ticked `new` row gives `newClient = { businessName, website: domain, reportDay: null }`;
  - picks are the chosen `FoundProperty` per service, skipping blocked services.

**Copy (mockup screen 2):**
- Step boxes: "Google connected", "Check the matches", "Create and link".
- Buttons: **Connect another Google login**, **Add one client**, **Create and link n**.
- Footer: "n selected · x get linked, y are created".
- The result toast uses the same verb: "Linked x, created y" plus skipped reasons.
- A blocked cell reads "Linked to <name>" or "Used by another agency".
- Login errors show above the table: "<email>: couldn't list Search Console sites (permission denied)".

- [ ] **Step 1: Write failing tests.**
  - A `website` row starts ticked and a `new` row unticked.
  - The footer count updates when you tick.
  - A blocked service renders its text and no picker.
  - Clicking **Create and link** calls the action with the mapped selections. The action is mocked; assert its arguments.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement both pages.**
  - Portal page: `portalAuth()`, which redirects when null. In preview, the **Create and link** button is disabled with "Preview is read-only".
  - Team page: `requireAdminOrManager()`.
- [ ] **Step 4: Run the tests, tsc and lint, then the visual check against mockup screen 2.**
  - In dev, connect a test Google login through **Connect another Google login** and confirm the table fills.
  - With no Google login available in dev, check with the mocked loader instead and say so in the report.
- [ ] **Step 5: Commit.** `feat(agency-workspace): add clients screen`

---

### Task 11: Report links and notes

**Files:**
- Create: `src/lib/reports/links.ts`
- Create: `src/lib/reports/notes.ts`
- Modify: `src/actions/agency-workspace.ts`: add `createReportLink(clientAccountId, expiresInDays?: number)`, `revokeReportLink(linkId)`, `addReportNote(clientAccountId, month, body)` and `deleteReportNote(noteId)`.
- Create: `src/components/agency-workspace/ReportLinkPanel.tsx`
- Create: `src/components/agency-workspace/ReportNotes.tsx`
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` and `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx` (from Task 5), to mount both panels.
- Test: `src/lib/reports/__tests__/links.test.ts`, `src/lib/reports/__tests__/notes.integration.test.ts`

**Interfaces — produces:**

```ts
export async function issueReportLink(clientAccountId: string, agencyId: string, createdById: string, expiresAt: Date | null): Promise<{ id: string; url: string }>; // token = 32 random bytes base64url; store sha256 hex; url = `${NEXT_PUBLIC_APP_URL}/r/${token}`
export async function resolveReportLink(token: string, now?: Date): Promise<{ clientAccountId: string; agencyId: string } | null>; // null when unknown, revoked, expired
export async function listReportLinks(clientAccountId: string): Promise<{ id: string; createdAt: Date; expiresAt: Date | null; revokedAt: Date | null }[]>;
export async function listReportNotes(agencyId: string, clientAccountId: string, month: string): Promise<{ id: string; body: string; createdAt: Date }[]>;
```

**Rules:**
- The token is returned once and never stored or logged.
- Actions use the same who-may rule as Task 6.
- `resolveReportLink` reads `@/lib/prisma`. It's a platform-only model and this isn't portal code.
- Notes go through `tenantDb(agencyId)`.
- `month` must match `/^\d{4}-(0[1-9]|1[0-2])$/`.

- [ ] **Step 1: Write failing tests.**
  - An issued token resolves.
  - A revoked one returns null.
  - An expired one (`expiresAt` < now) returns null.
  - A random token returns null.
  - The stored `tokenHash` isn't equal to the token.
  - Agency B can't add a note to A's client ("Forbidden").
  - A bad month throws.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the libs, actions and panels.**
  - The panel shows **Create report link** and, once, the URL with a Copy button. Below that it lists links with **Revoke**.
  - The notes panel takes a month select (last 12) and a textarea, then **Add update**.
- [ ] **Step 4: Run the tests and tsc.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(reports): secret client report links and monthly update notes`

---

### Task 12: Client report page

**Files:**
- Create: `src/lib/reports/client-report.ts`
- Create: `src/app/r/[token]/page.tsx` (outside every route group with an auth layout; add `/r/` to the public paths in `src/proxy.ts`)
- Create: `src/components/client-report/*` (`ReportHeader`, `HeroRow`, `KpiTiles`, `TopSearches`, `UpdateNotes`, `NotActive`)
- Test: `src/lib/reports/__tests__/client-report.test.ts`, `src/app/r/__tests__/no-platform-brand.test.tsx`

**Interfaces — produces:**

```ts
export type ClientReport = {
  client: { name: string };
  agency: { brandName: string; logoUrl: string | null; accent: string }; // accent = accentColor ?? "#334155"
  month: string; months: string[]; // last 12, newest first
  hero: { beforeAfter: { from: number; to: number; fromMonth: string } | null; calls: { value: number; prev: number | null } | null; third: { label: string; value: number; prev: number | null } | null };
  kpis: { key: "gscClicks" | "sessions" | "gbpActions"; label: string; value: number | null; prev: number | null; reason?: string }[];
  topSearches: { query: string; clicks: number; position: number; positionChange: number | null }[];
  notes: { body: string; createdAt: string }[];
  empty: boolean; // true when every source has no data for the month
};
export async function getClientReport(agencyId: string, clientAccountId: string, month: string): Promise<ClientReport>;
```

**Rules (spec §5.4):**
- Reads come from the analytics store reader (`src/lib/analytics-store/read.ts`; the portal analytics loaders show the pattern) and `tenantDb(agencyId)`.
- `beforeAfter.from` is GSC clicks in the earliest full month with data, searching at most 18 months back. It's null when that month equals the selected one.
- **The page:**
  - unknown, revoked or expired token → `NotActive`, with the text "This report link isn't active. Ask your agency for a new one." and no brand;
  - `export const metadata` sets `robots: { index: false, follow: false }`;
  - the title is `"<client> · <agency brandName>"`;
  - responses carry `Cache-Control: private, no-store` (set in `src/proxy.ts` for `/r/`);
  - `?month=YYYY-MM` selects the month; invalid values fall back to the latest;
  - every section hides when its data is null or empty;
  - `empty` shows "No data for this month yet" under the header (Review Focus 4);
  - the accent colour is applied as a CSS variable on the page root (`style={{ "--report-accent": accent }}`). It's the only hex value allowed in components.

- [ ] **Step 1: Write failing tests.**
  - `getClientReport` with a seeded store month returns KPI values and prev.
  - With no data, `empty === true` and `kpis` values are null with `reason`.
  - `beforeAfter` uses the first month.
  - Render test:
    - the rendered HTML of a real report, an empty report and `NotActive` contains none of "Reporting CEO", "Agency SEO", "Magnet", "MagnetOS" or "info@team.marketing" (case-insensitive);
    - the empty report shows "No data for this month yet" and no "0".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Visuals follow mockup screen 3: white cards, a big before→after number in the accent colour, ▲ in `--good`, ▼ in `--bad`.
- [ ] **Step 4: Run the tests, tsc, lint and the visual check.** Issue a link in dev for a client with store data and open `/r/<token>` in light and dark.
- [ ] **Step 5: Commit.** `feat(reports): agency-branded client report page`

---

### Task 13: Client sign-in lands on the report; client-facing sign-in look

**Files:**
- Modify: `src/proxy.ts` and the post-sign-in redirect for role CLIENT (find it via `client-login-form.tsx` → its action)
- Create: `src/app/(client)/my-report/page.tsx`. It picks the client from `Project.clientUsers` → `ClientAccount`: one client renders the report; several show a picker. It reuses the Task 12 components through `getClientReport`.
- Modify: `src/app/(auth)/client-login/page.tsx` (agency brand from `verifyBrandToken`, else neutral slate; no red)
- Test: `src/lib/__tests__/client-role-routes.test.ts`

**Interfaces:**
- Consumes: `getClientReport` (Task 12).

**Rules:**
- CLIENT users requesting any MagnetOS client-area route (projects, tasks, tickets) are redirected to `/my-report`.
- `/my-report?client=<id>` must be one of the user's own clients, else 404.

- [ ] **Step 1: Write failing tests.**
  - A CLIENT session hitting `/projects/x` redirects to `/my-report`.
  - `/my-report?client=` with a client not linked to the user returns 404.
  - The client-login page without a brand token contains none of the platform names, and uses no `--primary` red class on its submit button.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests and tsc.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(reports): client users land on their report`

---

### Task 14: Rankings, map grid and AI visibility cards (only when data exists)

**Files:**
- Modify: `src/lib/reports/client-report.ts` (adds `rankings`, `mapGrid` and `aiVisibility`, each nullable)
- Create: `src/components/client-report/RankingsCard.tsx`, `MapGridCard.tsx`, `AiVisibilityCard.tsx`
- Test: extend `src/lib/reports/__tests__/client-report.test.ts`

**Interfaces — produces (added to `ClientReport`):**

```ts
rankings: { weeks: { top3: number; top10: number; top20: number; rest: number }[]; top3: number; top10: number; gained: number } | null; // from the GSC rank compare reader (commit 9cd64d8a: per query and device)
mapGrid: { links: { label: string; url: string }[] } | null; // SEO Utils grid links for the client (src/actions/seo-utils.ts listSeoUtilsLinks("GRID")): shown as links/embeds, not recomputed
aiVisibility: { engine: string; mentioned: boolean }[] | null; // the cached LLM visibility result; null when nothing is cached (never trigger a fetch from the report page)
```

**Rules:**
- None of these starts a network fetch from the report page; they read stored or cached data only.
- Ranking bars use `--chart-rank-1..4`.

- [ ] **Step 1: Write failing tests.**
  - With no rank-compare rows, `rankings === null` and the card isn't rendered.
  - With rows, the weekly buckets sum to the tracked query count.
  - With no cached LLM result, `aiVisibility === null`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests and the visual check against mockup screen 3.**
- [ ] **Step 5: Commit.** `feat(reports): rankings, map grid and ai visibility cards`

---

## Finish

- [ ] **Run the whole suite.** Run `npm test`, `npx tsc --noEmit` and `npm run lint`, all green.
- [ ] **Document the feature.**
  - Add the agency workspace and reports to a rules file (`.claude/rules/white-label.md`, or a new `.claude/rules/agency-workspace.md` with `paths:` frontmatter) and a row in `CLAUDE.md`'s Feature index.
  - Add `ClientReportLink` / `AgencyGoogleLogin` to `.claude/rules/database.md`.
- [ ] **Hand over.** Report to Jom with light and dark screenshots of the four screens. Don't push.
