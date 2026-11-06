# Agency Features and Google Logins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each agency have its own set of tools and automations, and make LSA and GBP work for white-label clients on their agency's own Google login.

**Architecture:** `Agency.features` is the one list of what an agency gets, enforced by shared helpers in `src/lib/agencies/features.ts` and shown through the sidebar. Google logins are `AgencyConnection` rows; `src/lib/agencies/google.ts` maps a GBP location or LSA customer id to its agency, so GBP and LSA functions pick the right login without their callers changing.

**Tech Stack:** Next.js 16 server actions, Prisma 7 + Postgres, shadcn/ui, Jest, Google OAuth 2, Google Business Profile APIs, Google Ads API v25, Python (GBP loader, pytest).

**Spec:** `docs/superpowers/specs/2026-11-07-white-label-agencies-design.md` (sections "Per-agency features" and "Agency Google logins")

## Global Constraints

- Build on branch `feat/white-label-agencies`. Earlier plan: `docs/superpowers/plans/2026-11-07-white-label-agencies.md`.
- Existing Magnet Marketing clients see no change. The house agency always has every feature and keeps today's env-var logins.
- An id on a white-label client never uses our Google login. No working agency login means the call fails.
- Feature rules don't read the switcher. `getAgencyScope` stays display-only.
- The database is shared by dev and prod. Migrations are additive and safe with older code running. Write `migration.sql` with the Write tool, never PowerShell. Ask the user before applying it.
- Tokens never reach the browser or logs. Encrypt with `saveConnection`.
- LSA and GBP WhatsApp alerts and reports stay blocked in white-label groups.
- Agency settings need a real ADMIN/MANAGER check (`requireAdminOrManager` allows MEMBER).
- UI follows `docs/ui-patterns.md`, in light and dark. The user starts the dev server.
- Commit only with the user's approval for this run, with lowercase prefixes, ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No pushing.

## Review Focus

- A client enrolled in an automation before its agency's feature is turned off: the next scheduled run skips it, and Run now refuses (Task 3).
- A GBP location id on a white-label client whose agency has no Google login: no call is made with our token, even if our login can reach that location (Task 6).
- An LSA customer id written with dashes or spaces (`439-351-0294`), or two ids in one field: it still maps to the right agency (Task 5).
- An agency's Google access revoked mid-run: the connection goes broken with one alert, and later calls fail fast without retrying the token on every tick (Task 5).
- Google sign-in returning no refresh token, or a callback state from another agency or user: nothing is saved (Task 5).

---

## File Structure

- `src/lib/agencies/features.ts`: feature keys and rules (client-safe parts in `constants.ts`).
- `src/components/admin/agencies/AgencyFeatures.tsx`: the Features checklist.
- `src/components/shared/FeatureNotEnabled.tsx`: the "not enabled" page body.
- `src/lib/agencies/google.ts`: id-to-agency mapping and agency access tokens.
- `src/app/api/integrations/google/connect/route.ts`, `src/app/api/integrations/google/oauth/callback/route.ts`: agency Google sign-in.
- `src/lib/lsa/clients.ts`: LSA customer ids held only in the hub.
- `tools/gbp-ingest/gbp_ingest.py`: several tokens.

---

### Task 1: Feature model and rules

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/agencies/constants.ts`
- Create: `prisma/migrations/20261107010000_agency_features/migration.sql`, `src/lib/agencies/features.ts`
- Test: `src/lib/agencies/__tests__/features.test.ts`

**Interfaces:**
- Produces, in `constants.ts`: `TOOL_FEATURES = ["tool:lsa", "tool:gbp", "tool:content", "tool:seo-fixes", "tool:photos", "tool:video", "tool:vault"] as const`, `type ToolFeature`, `DEFAULT_AGENCY_FEATURES = ["tool:lsa", "tool:gbp"]`, `automationFeature(key: string): string` returning `automation:<key>`, `TOOL_HREF_FEATURE: Record<string, ToolFeature>` from `/tools/lsa` to `tool:lsa` and so on.
- Produces, in `features.ts`: `agencyHasFeature(agency: { kind: string; features: string[] }, feature: string): boolean`; `featureClientWhere(feature: string): Prisma.ClientAccountWhereInput`; `clientHasFeature(clientAccountId: string, feature: string): Promise<boolean>`; `scopedFeatures(scope: string | null): Promise<string[] | null>` (null = no limit: all agencies, or the house agency); `scopeAllowsFeature(scope: string | null, feature: string): Promise<boolean>`.

- [ ] **Step 1: Add the schema and write the migration**

`Agency.features String[] @default([])`. Migration: `ALTER TABLE "Agency" ADD COLUMN "features" TEXT[] DEFAULT ARRAY[]::TEXT[];`. Run `npx prisma generate`. Ask the user before `npx prisma migrate deploy`.

- [ ] **Step 2: Write the failing tests**

```ts
it("the house agency has everything, whatever its list says", () => {
  expect(agencyHasFeature({ kind: "HOUSE", features: [] }, "tool:content")).toBe(true);
});
it("a white-label agency has only its list", () => {
  const a = { kind: "WHITE_LABEL", features: ["tool:lsa"] };
  expect(agencyHasFeature(a, "tool:lsa")).toBe(true);
  expect(agencyHasFeature(a, "tool:content")).toBe(false);
});
it("featureClientWhere keeps house clients and clients of agencies with the feature", () => {
  expect(featureClientWhere("tool:gbp")).toEqual({
    OR: [{ agency: { kind: "HOUSE" } }, { agency: { features: { has: "tool:gbp" } } }],
  });
});
it("clientHasFeature is false for a missing client", async () => { /* findUnique null */ });
it("scopedFeatures is null for all agencies and for the house agency", async () => { /* ... */ });
it("scopedFeatures is the agency's list for a white-label agency", async () => { /* ... */ });
it("scopeAllowsFeature follows scopedFeatures", async () => { /* ... */ });
```

- [ ] **Step 3: Run them and confirm they fail**

Run: `npx jest src/lib/agencies/__tests__/features`
Expected: FAIL, module not found.

- [ ] **Step 4: Implement `features.ts` and the constants**

- [ ] **Step 5: Run the tests, then commit**

Run: `npx jest src/lib/agencies/__tests__/features`
Expected: PASS.

```bash
git add prisma src/lib/agencies
git commit -m "feat(agencies): add per-agency feature list"
```

### Task 2: Features checklist and hiding

**Files:**
- Create: `src/components/admin/agencies/AgencyFeatures.tsx`, `src/components/shared/FeatureNotEnabled.tsx`
- Modify: `src/actions/agencies.ts`, `src/components/admin/agencies/AgencyDetail.tsx`, `src/app/(dashboard)/layout.tsx`, `src/components/shared/sidebar.tsx`, `src/actions/automations.ts` (`listAutomations`), and the pages `src/app/(dashboard)/tools/{lsa,gbp,content,seo-fixes,photos,video,vault}/page.tsx`, `src/app/(dashboard)/automations/[key]/page.tsx`
- Test: cases in `src/actions/__tests__/agencies.test.ts`, new `src/lib/__tests__/sidebar-features.test.ts`

**Interfaces:**
- Consumes: `scopedFeatures`, `scopeAllowsFeature`, `TOOL_FEATURES`, `DEFAULT_AGENCY_FEATURES`, `automationFeature`, `TOOL_HREF_FEATURE` (Task 1).
- Produces: `setAgencyFeatures(agencyId: string, features: string[]): Promise<Result>`; `getAgencyDetail` adds `features` and `automations: { key: string; name: string }[]`; `visibleToolItems<T extends { href: string }>(items: T[], enabled: string[] | null): T[]` exported from `src/lib/agencies/features.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
it("a new agency starts with LSA and GBP", async () => {
  await createAgency({ name: "K", brandName: "K" });
  expect(db.agency.create.mock.calls[0][0].data.features).toEqual(["tool:lsa", "tool:gbp"]);
});
it("setAgencyFeatures rejects a MEMBER", async () => { /* throws Forbidden */ });
it("setAgencyFeatures refuses the house agency", async () => { /* ok: false */ });
it("setAgencyFeatures drops unknown keys", async () => {
  db.automation.findMany.mockResolvedValue([{ key: "blog-social" }]);
  await setAgencyFeatures("a1", ["tool:lsa", "automation:blog-social", "tool:nope", "automation:nope"]);
  expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:lsa", "automation:blog-social"]);
});
it("visibleToolItems shows everything with no limit", () => { /* enabled null */ });
it("visibleToolItems hides tools the agency doesn't have", () => {
  const items = [{ href: "/tools/lsa" }, { href: "/tools/content" }];
  expect(visibleToolItems(items, ["tool:lsa"])).toEqual([{ href: "/tools/lsa" }]);
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/actions/__tests__/agencies src/lib/__tests__/sidebar-features`
Expected: FAIL.

- [ ] **Step 3: Implement**

- Agency page: a Features card with one group of tool checkboxes and one of automation checkboxes, saved with a button. Hidden for the house agency, with a line saying it has everything.
- Layout passes `enabledFeatures` (`scopedFeatures(agencyScope)`) to `Sidebar`, which filters `toolsItems` with `visibleToolItems`. The Tools section hides when empty.
- `listAutomations` filters rows by the scope's features; the hub needs nothing else.
- Each listed page checks `scopeAllowsFeature` right after its existing auth check, and returns `<FeatureNotEnabled />` when false. For `automations/[key]`, use `automationFeature(key)`. Copy: "This isn't turned on for this agency. You can change that under Settings → Agencies."

- [ ] **Step 4: Run the tests, types and lint, then commit**

Run: `npx jest src/actions/__tests__/agencies src/lib/__tests__/sidebar-features && npx tsc --noEmit`
Expected: PASS, no type errors.

```bash
git add src
git commit -m "feat(agencies): choose features per agency and hide the rest"
```

### Task 3: Enforce features in lists, enrollment and runs

**Files:**
- Modify: `src/actions/automations.ts`, `src/lib/automations/scheduler.ts`, `src/lib/automations/run-client.ts`, `src/lib/seo-autopilot/fanout.ts`, `src/lib/seo-autopilot/scan.ts` (`startSeoScan`), `src/lib/highlights/automation.ts`, `src/lib/blog/content-runs.ts` (`blogRunRefusal`), `src/actions/blog.ts`, `src/actions/video-editor.ts`, `src/actions/photos.ts`, `src/actions/gbp.ts`, `src/actions/vault.ts`, `src/actions/seo-fixes.ts`
- Test: `src/lib/automations/__tests__/agency-features.test.ts`

**Interfaces:**
- Consumes: `featureClientWhere`, `clientHasFeature`, `automationFeature` (Task 1).
- Produces: `setAutomationClientEnrollment` returns `{ ok: false, error }` when the agency lacks the feature. `listBlogClients(feature = "tool:content")`.

- [ ] **Step 1: Write the failing tests**

```ts
it("enrolling refuses a client whose agency lacks the automation", async () => { /* ok: false, no upsert */ });
it("un-enrolling always works", async () => { /* enabled false: upsert runs */ });
it("scheduled runs only load clients whose agency has the automation", async () => {
  await runAutomation(automation, now);
  expect(db.automationClient.findMany.mock.calls[0][0].where.clientAccount).toMatchObject(
    featureClientWhere("automation:photo-optimization"),
  );
});
it("Run now refuses a client whose agency lacks the automation", async () => {
  expect(await runAutomationForClient("auto1", "c1")).toMatchObject({ ok: false });
});
it("SEO Autopilot's scheduled clients need the automation", async () => { /* autopilotClients with feature */ });
it("Monthly highlights' scheduled clients need the automation", async () => { /* runnableClients where */ });
it("a blog run from Tools refuses a client without tool:content", async () => { /* blogRunRefusal */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/automations/__tests__/agency-features`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `runAutomation`: add the feature to the enrollment `where`. `runAutomationForClient`: check `clientHasFeature` first, for every key, before the Highlights and SEO branches. It needs the key from `automationKey`.
- `autopilotClients` takes the feature only when not `includeDisabled`; `listSeoClients` filters with `tool:seo-fixes`. `runnableClients` adds the Highlights feature.
- `listAutomationClients`: add `featureClientWhere(automationFeature(key))` so lists match what can run; keep already-enrolled clients visible only when their agency still has it.
- Add `featureClientWhere` to: `listBlogClients` (`listVideoClients` passes `tool:video`), `listPhotoClients` (`tool:photos`), `listGbpClientRows` + cancelled list (`tool:gbp`), `listVaultClients` (`tool:vault`). Filter `listSeoFixes` rows by `tool:seo-fixes` through `clientAccount`. `loadContentData` isn't changed: it shows only what was already made.

- [ ] **Step 4: Run the full suite, then commit**

Run: `npx jest && npx tsc --noEmit`
Expected: PASS. Add mocks to existing tests where a new call needs them.

```bash
git add src
git commit -m "feat(agencies): enforce features in lists, enrollment and runs"
```

### Task 4: Connect an agency's Google login

**Files:**
- Create: `src/app/api/integrations/google/connect/route.ts`, `src/app/api/integrations/google/oauth/callback/route.ts`, `src/lib/agencies/google-oauth.ts`
- Modify: `src/lib/oauth-state.ts`, `src/components/admin/agencies/AgencyDetail.tsx`, `src/actions/agencies.ts`
- Test: `src/lib/agencies/__tests__/google-oauth.test.ts`

**Interfaces:**
- Consumes: `saveConnection` (earlier plan).
- Produces, in `google-oauth.ts`: `type AgencyGoogleService = "GOOGLE_GBP" | "GOOGLE_ADS"`; `googleClientFor(service): { id: string; secret: string } | null` (`GOOGLE_GBP_CLIENT_ID/SECRET`, `GOOGLE_ADS_CLIENT_ID/SECRET`); `buildAgencyGoogleAuthUrl(service, state): string`; `exchangeAgencyGoogleCode(service, code): Promise<{ refreshToken: string }>`; `signAgencyGoogleState({ agencyId, service, managerCustomerId?, userId })`, `verifyAgencyGoogleState(state)`.
- Scopes: `https://www.googleapis.com/auth/business.manage` for GBP; `https://www.googleapis.com/auth/adwords` for Ads. `access_type=offline`, `prompt=consent`. Redirect URI: `${NEXT_PUBLIC_APP_URL}/api/integrations/google/oauth/callback`.
- Secrets saved: GBP `{ refreshToken }`; Ads `{ refreshToken, managerCustomerId }` (digits only).

- [ ] **Step 1: Write the failing tests**

```ts
it("asks for offline access and a fresh consent", () => { /* access_type, prompt, scope per service */ });
it("rejects a state signed for another purpose", () => { /* verify returns null */ });
it("rejects an expired state", () => { /* now past 10 minutes */ });
it("throws when Google returns no refresh token, so nothing is saved", async () => { /* ... */ });
it("the callback saves the token for the agency in the state", async () => { /* saveConnection args */ });
it("the callback refuses a state started by a different user", async () => { /* no save */ });
it("the callback refuses the house agency", async () => { /* no save */ });
it("connect refuses a MEMBER", async () => { /* 403 */ });
it("connect requires a manager account id for Google Ads, digits only after cleaning", async () => { /* 439-351-0294 becomes 4393510294 */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/agencies/__tests__/google-oauth`
Expected: FAIL.

- [ ] **Step 3: Implement**

Generalize `oauth-state.ts` with an extra payload: `signOAuthState(purpose, { clientAccountId, userId, extra? })`, leaving existing callers unchanged; the agency flow puts `agencyId` in `clientAccountId` and `service` + `managerCustomerId` in `extra`. The agency page replaces "Coming later" with **Connect Google** on both rows, plus a manager id input for Ads, and shows success or error from query params. The GBP label is the account names from `listLocations`' accounts call; the Ads label is the manager id.

- [ ] **Step 4: Run the tests, then commit**

Run: `npx jest src/lib/agencies/__tests__/google-oauth`
Expected: PASS.

```bash
git add src
git commit -m "feat(agencies): connect an agency's Google login"
```

### Task 5: Which login does an id use

**Files:**
- Create: `src/lib/agencies/google.ts`
- Test: `src/lib/agencies/__tests__/google.test.ts`

**Interfaces:**
- Consumes: `getConnectionSecrets`, `markConnectionBroken`, `AgencyConnectionError` (earlier plan); `googleClientFor` (Task 4).
- Produces: `agencyForGbpLocation(locationOrPostName: string): Promise<string | null>`; `agencyForLsaCustomer(customerId: string): Promise<string | null>` (null = house); `getAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): Promise<string>`; `agencyManagerId(agencyId: string): Promise<string>`; `clearAgencyGoogleCache()` (tests, and after `setClientAgency`).

- [ ] **Step 1: Write the failing tests**

```ts
it("maps a location or post name on a white-label client to its agency", async () => {
  mockClients([{ agencyId: "a1", gbpLocationIds: "locations/9", lsaCustomerId: null }]);
  expect(await agencyForGbpLocation("accounts/1/locations/9")).toBe("a1");
  expect(await agencyForGbpLocation("accounts/1/locations/9/localPosts/5")).toBe("a1");
});
it("is null for an id not on a white-label client", async () => { /* house */ });
it("maps LSA ids with dashes, spaces and several in one field", async () => {
  mockClients([{ agencyId: "a1", lsaCustomerId: "111, 439-351-0294", gbpLocationIds: null }]);
  expect(await agencyForLsaCustomer("4393510294")).toBe("a1");
  expect(await agencyForLsaCustomer("111")).toBe("a1");
});
it("only loads white-label clients, and caches for a minute", async () => { /* where + one query */ });
it("refreshes with the service's own OAuth client", async () => { /* client_id from GOOGLE_ADS_CLIENT_ID */ });
it("caches a token per agency and service", async () => { /* one fetch for two calls, two for two agencies */ });
it("invalid_grant marks the connection broken, alerts once and throws AgencyConnectionError", async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
  await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(markConnectionBroken).toHaveBeenCalledWith("a1", "GOOGLE_GBP", expect.any(String));
  expect(notifyDiscord).toHaveBeenCalledTimes(1);
});
it("a broken connection fails without calling Google", async () => { /* getConnectionSecrets rejects, no fetch */ });
it("a passing server error doesn't mark it broken", async () => { /* 500: throws, not broken */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/agencies/__tests__/google`
Expected: FAIL.

- [ ] **Step 3: Implement `google.ts`**

Refresh within 5 minutes of expiry, as `src/lib/gbp/oauth.ts` does. Location matching uses the `locations/<id>` segment, as `idMatchesLocation` does. LSA ids compare digits only (`normCustomerId`). Only alert when `markConnectionBroken` returns true. Call `clearAgencyGoogleCache` in `setClientAgency` and after a Google connect.

- [ ] **Step 4: Run the tests, then commit**

Run: `npx jest src/lib/agencies/__tests__/google`
Expected: PASS.

```bash
git add src
git commit -m "feat(agencies): resolve which Google login an id uses"
```

### Task 6: GBP on the agency's login

**Files:**
- Modify: `src/lib/gbp/api.ts`, `src/lib/gbp/linkage.ts`, `src/lib/blog/channels/gbp.ts`, `src/actions/gbp.ts`, `src/lib/clients/sync-magnet.ts`
- Test: `src/lib/gbp/__tests__/api-agency.test.ts`, update `src/lib/gbp/__tests__/linkage-agency.test.ts`, `src/lib/blog/channels/__tests__/gbp-agency.test.ts`, `src/lib/clients/__tests__/sync-magnet-agency.test.ts`

**Interfaces:**
- Consumes: `agencyForGbpLocation`, `getAgencyGoogleToken` (Task 5); `clientHasFeature` (Task 1).
- Produces: `listLocations(force?: boolean, agencyId?: string | null)`; `GbpLinkage` gains `agencyByLocation: Map<string, string | null>`; `clientAccountToMagnetPatch(account, opts?: { pushGbpIds?: boolean })`.

- [ ] **Step 1: Write the failing tests**

```ts
it("a call on a white-label location uses the agency's token", async () => {
  (agencyForGbpLocation as jest.Mock).mockResolvedValue("a1");
  await replyToReview("accounts/1/locations/9", "r1", "thanks");
  expect(fetchHeaders().Authorization).toBe("Bearer agency-token");
  expect(getGbpAccessToken).not.toHaveBeenCalled();
});
it("a white-label location with no working login fails and never uses our token", async () => {
  (agencyForGbpLocation as jest.Mock).mockResolvedValue("a1");
  (getAgencyGoogleToken as jest.Mock).mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "K"));
  await expect(replyToReview("accounts/1/locations/9", "r1", "x")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(getGbpAccessToken).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
it("a house location uses our token", async () => { /* ... */ });
it("batchGetReviews picks the login from its location names", async () => { /* ... */ });
it("listLocations caches per agency", async () => { /* two agencies, separate results */ });
it("a white-label client with the feature and a login gets its agency's locations", async () => { /* linkage */ });
it("a white-label client without tool:gbp gets none, and Google isn't called", async () => { /* linkage */ });
it("a white-label client with no login gets none", async () => { /* linkage, no throw */ });
it("the linkage graph merges agencies and one failing agency doesn't break the rest", async () => { /* ... */ });
it("a location is only matched to clients of the agency whose login found it", async () => { /* ... */ });
it("the blog connector's message says the agency's login isn't connected", async () => { /* ... */ });
it("pushes GBP ids for a white-label client when asked, and still withholds the rest", () => { /* patch */ });
it("applyGbpBackfill refuses a location from another agency's login", async () => { /* ... */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/gbp src/lib/blog/channels src/lib/clients`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `authed(url, init, locationName)`: resolve the agency and token; only `null` uses `getGbpAccessToken`. Every location-based function passes its name; `batchGetReviews` passes its first location name. Cache locations in a `Map` keyed by agency id or `"house"`.
- `getClientGbpLocations`: for a white-label client, return `[]` without `tool:gbp` or a working `GOOGLE_GBP` connection; otherwise match against `listLocations(false, agencyId)`. Remove the old block.
- `resolveGbpLinkage`: run for the house agency, then each white-label agency with a `GOOGLE_GBP` connection and `tool:gbp`, matching only that agency's clients, and merge. Catch per-agency failures. Assign lists show a location only for clients of the same agency, and `applyGbpBackfill` refuses a mismatch and uses the same push rule.
- `syncClientAccountToMagnet`: `pushGbpIds` is true when the agency has a `GOOGLE_GBP` connection. `isGbpConfigured()` still gates house paths. Paths behind it must not block agencies when our own token is unset; add `canUseGbp(clientAccountId)` only if a test shows a real path blocked.

- [ ] **Step 4: Run the full suite, then commit**

Run: `npx jest && npx tsc --noEmit`
Expected: PASS.

```bash
git add src
git commit -m "feat(gbp): run white-label clients on their agency's Google login"
```

### Task 7: LSA on the agency's login

**Files:**
- Create: `src/lib/lsa/clients.ts`
- Modify: `src/lib/lsa/ads-api.ts`, `src/lib/lsa/api.ts`, `src/lib/lsa/call-intel.ts`, `src/lib/lsa/sync.ts`, `src/lib/lsa/scheduler.ts`, `src/lib/lsa/recordings-drive.ts`, `src/actions/lsa-automation.ts`, `src/lib/agencies/recipients.ts`
- Test: `src/lib/lsa/__tests__/ads-api-agency.test.ts`, `src/lib/lsa/__tests__/clients.test.ts`, update `active-ids-agency.test.ts`, `followups-agency.test.ts`

**Interfaces:**
- Consumes: `agencyForLsaCustomer`, `getAgencyGoogleToken`, `agencyManagerId` (Task 5).
- Produces, in `clients.ts`: `whiteLabelLsaRows(): Promise<{ agencyId: string; clientAccountId: string; magnetClientId: number | null; businessName: string; lsaCustomerId: string; ready: boolean }[]>` (`ready` = ACTIVE client, agency has `tool:lsa` and a working `GOOGLE_ADS` connection).
- Changes: `downloadRecording(url: string, customerId: string)`.

- [ ] **Step 1: Write the failing tests**

```ts
it("a white-label customer uses the agency's token and manager id", async () => {
  (agencyForLsaCustomer as jest.Mock).mockResolvedValue("a1");
  await searchLeads("111");
  expect(fetchHeaders()).toMatchObject({ Authorization: "Bearer agency-token", "login-customer-id": "999" });
  expect(getAccessToken).not.toHaveBeenCalled();
});
it("a white-label customer with no login fails and never uses our token", async () => { /* ... */ });
it("a house customer keeps our token and MCC", async () => { /* ... */ });
it("the Local Services report uses the agency's manager id", async () => { /* query string */ });
it("downloadRecording uses the customer's login", async () => { /* ... */ });
it("isAdsReplyConfigured doesn't stop agency work when our env vars are unset", async () => { /* tick still runs ready clients */ });
it("active ids include ready white-label clients even though analytics has no id", async () => { /* ... */ });
it("active ids leave out white-label clients that aren't ready", async () => { /* ... */ });
it("follow-ups skip a white-label lead that isn't ready, and send for one that is", async () => { /* ... */ });
it("Tools → LSA lists white-label accounts, respecting the scope", async () => { /* listLsaAccounts */ });
it("the LSA account header finds a white-label client's name", async () => { /* fallback to hub */ });
it("the recordings folder resolves through the hub for a white-label client", async () => { /* ... */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/lsa`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `adsHeaders(customerId)` and `authedJson` resolve the login per customer. `api.ts` swaps `managerCustomerId` from the same place; both keep sending the developer-token header as they do today.
- `listActiveLsaCustomerIds`: magnet ids minus all white-label ids, plus `ready` white-label ids. Ticks gated by `isAdsReplyConfigured()` / `isLsaConfigured()`: when false, run only the agency ids instead of stopping.
- `tickLsaFollowups`: skip white-label leads whose id isn't `ready`.
- `listLsaAccounts`: merge `whiteLabelLsaRows` into the rows before scoping, using `magnetClientId` for the project lookup. Show not-ready accounts so the team can see them, with sends disabled because they aren't in active ids. The header and `resolveLsaRecordingsFolder` check the hub first for white-label ids.
- `resolveProjectForLsaCustomer` stays magnet-only: its only users send WhatsApp alerts, which stay blocked.
- Check default LSA reply templates for our agency name with `grep -rn "Magnet" src/lib/lsa`; the earlier grep found none in `src/lib/lsa/*.ts` that a consumer sees, but confirm before finishing. Replace any it finds.

- [ ] **Step 4: Run the full suite, then commit**

Run: `npx jest && npx tsc --noEmit`
Expected: PASS.

```bash
git add src
git commit -m "feat(lsa): run white-label clients on their agency's Google login"
```

### Task 8: GBP loader with several tokens

**Files:**
- Modify: `tools/gbp-ingest/gbp_ingest.py`
- Test: `tools/gbp-ingest/tests/test_runner.py`

**Interfaces:**
- Produces: `load_credentials(base_dir)` returns `(dsn, [google_tuple, ...])`, the first from `token_info_gmb.json` or env, the rest from `token_info_gmb_*.json` in sorted order. `MultiApi(apis)` has the same fetch methods as `GbpApi`, used by `run` unchanged.

- [ ] **Step 1: Write the failing tests**

```python
def test_load_credentials_adds_agency_token_files(tmp_path): ...  # 2 tuples, main first
def test_a_bad_agency_token_file_names_the_file(tmp_path): ...    # SystemExit mentions it
def test_multi_api_uses_the_first_token_that_can_read_a_location(): ...  # 403 then 200
def test_multi_api_remembers_which_token_worked(): ...             # second call skips the 403
def test_multi_api_raises_when_no_token_can_read_it(): ...         # LocationError, recorded once
def test_one_token_behaves_as_before(): ...                        # GbpApi calls unchanged
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `cd tools/gbp-ingest && python -m pytest tests/test_runner.py -q`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement**

Only a permission or not-found failure moves on to the next token; a network or server error is raised as today. Update the module docstring with the file naming and that each file is an authorized-user token with `business.manage`.

- [ ] **Step 4: Run the tests, then commit**

Run: `cd tools/gbp-ingest && python -m pytest -q`
Expected: PASS.

```bash
git add tools/gbp-ingest
git commit -m "feat(gbp-ingest): read locations with several agency tokens"
```

### Task 9: Docs and final check

**Files:**
- Modify: `CLAUDE.md`, `docs/superpowers/specs/2026-11-07-white-label-agencies-design.md`

- [ ] **Step 1: Update the docs**

In the "White-label agencies" section of `CLAUDE.md`: add features, agency Google logins, and the setup below, and remove "Our Google logins" blocking text and "agency Google logins" from "Not built yet".

- [ ] **Step 2: Run everything**

Run: `npx jest && npx tsc --noEmit && npm run lint`
Expected: tests and types pass; lint shows only warnings or errors that were already there.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md docs
git commit -m "docs: agency features and Google logins"
```

## Setup the user must do (not code)

- Add `${NEXT_PUBLIC_APP_URL}/api/integrations/google/oauth/callback` as a redirect URI on both OAuth clients, `GOOGLE_GBP_CLIENT_ID` and `GOOGLE_ADS_CLIENT_ID`, for each environment.
- Confirm both consent screens are "In production". In Testing, refresh tokens expire after 7 days.
- Confirm the Cloud project behind `GOOGLE_ADS_CLIENT_ID` has Basic or Standard API access. Access levels now belong to the project.
- Create `kogan@marketingteam.pro` or similar, have the agency add it as manager on its business group and to its Google Ads manager account, and accept both invites.
- For GBP analytics, copy a `token_info_gmb_<agency>.json` to the loader vendor.
