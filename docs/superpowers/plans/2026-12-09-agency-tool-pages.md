# Agency tool pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every switched-on tool (Business Profile, Local Services Ads, Content, SEO Fixes, Map grids) gets a page in the agency portal (`/portal/tools/<tool>`) with To review / Clients / History and Add clients. The team's `/tools/<tool>` pages become cross-agency overviews that open those pages.

**Architecture:** There is one write path per action. Each write lives in a lib helper that takes a `db` (`prisma` for the team, `tenantDb(agencyId)` for the portal; tenantDb's scoping does the ownership check). LSA models are platform-only, so LSA proves ownership through the client's Google Ads ids instead. Each tool has:
- a reader in `src/lib/tool-pages/<tool>.ts` that returns the three tabs' data for one agency, or counts for all agencies;
- portal actions in `src/actions/portal-tools/<tool>.ts`;
- a page in `src/app/(portal)/portal/tools/<tool>/page.tsx`, built on one shared shell (`src/components/tool-pages/`).

The existing team components that are reused take an injected `actions` object (the `MapGridActions` pattern), so the team and the portal pass their own actions.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7 (`tenantDb`), Zod, Jest, shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-09-agency-workspace-tools-design.md` (§6 tool pages, §6.4 Run now, §6.5 team overviews, §8 tests, build steps 3–8). Steps 0–2 are built (`docs/superpowers/plans/2026-12-09-agency-workspace-foundation.md`).

## Global Constraints

- Reads use `portalAuth()`; writes use `requirePortalWrite()` (`src/lib/portal/write-guard.ts`). `src/actions/__tests__/portal-write-guard.test.ts` must list every new portal write action.
- Guard order in every portal write:
  1. `requirePortalWrite()`
  2. ownership (`tenantDb(agencyId)`, or `ownedLsaCustomer` for LSA). A missing record and another agency's record return the same text: `"Not found"`.
  3. feature (`tool:<tool>`; Run now / enrol use the automation key where §6.2 says so)
  4. the shared lib helper.
- The agency id always comes from the session (`me.agencyId`), never from input.
- Portal actions accept only the agency fields of §6.2. Team-only fields in the input are stripped by the Zod schema and change nothing.
- Run now (§6.4):
  - `portalMayRunNow(me, tool)`, else `RUN_NOW_REFUSED` ("Ask your account manager to run this."). The button is hidden for agency users without the key.
  - Agency users get once per client per tool per 24 h; team viewers are not limited.
  - Scheduled runs are unaffected.
- Content and SEO Fixes enrolment is team ADMIN / MANAGER only. Agency users see "Ask your account manager to add clients."
- Content: tool on but automation off → To review and History still work, and the page shows "Automatic runs are off for your plan."
- Paging is 50 per page, server side, `?page=N` per tab.
- Portal mode never shows raw provider errors or the grey account address. Use `"Publishing failed. Try again, or ask your account manager."` / `"Something went wrong. Ask your account manager."` instead.
- Only ACTIVE clients appear on tool pages and in overviews.
- UI must work in light and dark mode with semantic tokens only. `<main className="app-canvas">` is the only scroll container.
- Nothing agency-facing shows "Magnet" or "MagnetOS".
- Tests cover two agencies. A cross-agency test (agency B can't read or change agency A's record by id) for every portal action. MEMBER is refused on every portal write.
- Jest in a worktree: `npx jest --testPathIgnorePatterns '\\node_modules\\' --testPathPatterns <pattern>`. Run npm / prisma / jest only with `.env` on `platform_dev` and `OUTBOUND_MODE=off`.
- Migration SQL is written with the Write tool (no BOM). Commits use lowercase prefixes, stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Two staff approve the same queued post or proposal at once.** The second gets `"Already handled"`, and nothing publishes or submits twice. Test in Task 3 (GBP post) and Task 5 (LSA rating).
2. **Provider error text on a failed post, run or scan.** Agency users see the plain portal message; team viewers see the raw error. Test in Task 3.
3. **`?page=` that is 0, negative, non-numeric or past the end.** It clamps to 1 / the last page, and the page never throws. Test in Task 1.
4. **An LSA customer id that is unlinked from the client after its config was saved, or a client with two LSA ids.** An unlinked id is `"Not found"` for the portal. Each linked id is its own row. Test in Task 4.
5. **A tool switched off while items are queued.** The page renders `FeatureNotEnabled`, every action refuses, and the nav hides the item. Test in Task 3 (pattern reused in 5–8).

---

## File map

| Path | Responsibility |
|---|---|
| `src/lib/tool-pages/types.ts` | `ToolStatus`, `ToolClientRow`, `ToolPageData`, `ToolCounts`, `clampPage`, `PAGE_SIZE = 50`, `portalErrorText` |
| `src/lib/tool-pages/run-now.ts` | `takeAgencyRunNow` 24 h limiter (model `PortalRunNow`) |
| `src/lib/tool-pages/{gbp,lsa,content,seo-fixes,map-grids}.ts` | per-tool readers: `load<Tool>Page(agencyId, tab, page)` and `<tool>Counts(agencyIds | "all")` |
| `src/lib/gbp/post-actions.ts`, `src/lib/gbp/reply-actions.ts`, `src/lib/gbp/config.ts` | GBP write helpers (extracted from `src/actions/gbp*.ts`) |
| `src/lib/lsa/config-write.ts`, `src/lib/lsa/lead-actions.ts`, `src/lib/lsa/clients.ts` | LSA write helpers, `ownedLsaCustomer` |
| `src/lib/blog/topic-actions.ts`, `src/lib/blog/post-review.ts`, `src/lib/blog/research/reject.ts`, `src/lib/automations/enrollment.ts` | Content write helpers |
| `src/lib/seo-autopilot/fix-actions.ts` | SEO Fixes write helpers |
| `src/actions/portal-tools/<tool>.ts` | portal actions |
| `src/components/tool-pages/ToolPageShell.tsx`, `ToolStatusChip.tsx`, `ToolClientsTable.tsx`, `AddClientsDialog.tsx`, `ToolOverview.tsx` | shared UI |
| `src/app/(portal)/portal/tools/<tool>/page.tsx` | portal pages |
| `src/app/(dashboard)/tools/<tool>/page.tsx` | team overviews (replaced) |
| `src/app/(dashboard)/admin/agencies/[agencyId]/tools/[tool]/route.ts` | opens an agency's tool page (`openAgency`) |

---

### Task 1: Shared tool-page kit

**Files:**
- Create: `src/lib/tool-pages/types.ts`, `src/lib/tool-pages/run-now.ts`, `src/components/tool-pages/{ToolPageShell,ToolStatusChip,ToolClientsTable,AddClientsDialog}.tsx`
- Create: `prisma/migrations/20261222000000_portal_run_now/migration.sql`
- Modify: `prisma/schema.prisma` (model `PortalRunNow`, relation on `ClientAccount`), `src/lib/tenant/model-paths.ts` (PARENTS: `PortalRunNow: ["clientAccount","clientAccountId","ClientAccount"]`)
- Test: `src/lib/tool-pages/__tests__/types.test.ts`, `src/lib/tool-pages/__tests__/run-now.test.ts`

**Interfaces:**
- Produces:
  - `type ToolKey = "gbp" | "lsa" | "content" | "seo-fixes" | "map-grids"` (equal to `RunNowTool`; re-export it, don't redefine).
  - `type ToolStatus = "on" | "off" | "setup" | "problem"`.
  - `type ToolClientRow = { clientAccountId: string; businessName: string; status: ToolStatus; problem: string | null; fixHref: string | null; last: string | null /* ISO */; next: string | null; mode: string; rowKey?: string }`.
  - `type ToolTab = "review" | "clients" | "history"`.
  - `type Paged<T> = { items: T[]; page: number; pages: number; total: number }`.
  - `type ToolCounts = { agencyId: string; on: number; setup: number; problem: number; review: number }`.
  - `PAGE_SIZE = 50`.
  - `clampPage(raw: string | undefined, total: number): number`.
  - `pageSlice<T>(items: T[], page: number): Paged<T>`.
  - `portalErrorText(kind: "publish" | "other"): string`.
  - `sortClientRows(rows: ToolClientRow[]): ToolClientRow[]`: problem first, then setup, on, off, then name.
  - `takeAgencyRunNow(me: PortalContext, db: TenantDb, clientAccountId: string, tool: ToolKey, now?: Date): Promise<string | null>`. It returns a refusal text or `null`, and logs a `PortalRunNow` row when `null` for an agency viewer.
  - `<ToolPageShell title tab counts={{review, clients, history}} automationOff? header? >` renders tabs as links (`?tab=`), with the "Automatic runs are off for your plan." line when `automationOff`.
  - `<ToolStatusChip status problem />`.
  - `<ToolClientsTable rows paged canWrite canRunNow onRunNow? renderMode? />` shows a "Fix" link when `fixHref` is set.
  - `<AddClientsDialog candidates: {id,businessName}[] onAdd(ids: string[]) disabledReason?: string />`.

- [ ] **Step 1: Write the failing tests**

```ts
// types.test.ts
expect(clampPage(undefined, 120)).toBe(1);
expect(clampPage("0", 120)).toBe(1);
expect(clampPage("-3", 120)).toBe(1);
expect(clampPage("abc", 120)).toBe(1);
expect(clampPage("9", 120)).toBe(3);          // 120 items / 50 → 3 pages
expect(clampPage("2", 0)).toBe(1);
const p3 = pageSlice(Array.from({ length: 120 }, (_, i) => i), 3);
expect({ page: p3.page, pages: p3.pages, total: p3.total }).toEqual({ page: 3, pages: 3, total: 120 });
expect(p3.items).toEqual(Array.from({ length: 20 }, (_, i) => 100 + i));
expect(sortClientRows([row("b","on"), row("a","off"), row("c","problem"), row("d","setup")]).map(r => r.businessName)).toEqual(["c","d","b","a"]);
expect(portalErrorText("publish")).toBe("Publishing failed. Try again, or ask your account manager.");
```

```ts
// run-now.test.ts (fake TenantDb with portalRunNow.findFirst/create)
it("lets an agency user run once per client per tool per 24 h", async () => {
  expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", t0)).toBeNull();
  expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", plusHours(t0, 23))).toMatch(/^You can run this again after .* UTC$/);
  expect(await takeAgencyRunNow(agencyMe, db, "c1", "lsa", plusHours(t0, 1))).toBeNull();   // other tool
  expect(await takeAgencyRunNow(agencyMe, db, "c2", "gbp", plusHours(t0, 1))).toBeNull();   // other client
  expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", plusHours(t0, 24))).toBeNull();
});
it("never limits or logs a team viewer", async () => {
  for (let i = 0; i < 3; i++) expect(await takeAgencyRunNow(teamMe, db, "c1", "gbp", t0)).toBeNull();
  expect(db.portalRunNow.create).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest --testPathIgnorePatterns '\\node_modules\\' --testPathPatterns tool-pages`
Expected: FAIL, modules not found.

- [ ] **Step 3: Add the model and migration**

Model:
```prisma
model PortalRunNow {
  id              String        @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  tool            String
  userId          String
  ranAt           DateTime      @default(now())
  @@index([clientAccountId, tool, ranAt])
}
```

- Write `migration.sql` by hand with the Write tool: CREATE TABLE, the index, and the FK with ON DELETE CASCADE.
- Apply it with `npx prisma migrate dev` against `platform_dev` (shadow `platform_shadow`).
- Add the model to PARENTS in `model-paths.ts`. `model-paths.test.ts` must pass.

- [ ] **Step 4: Implement `types.ts` and `run-now.ts`**

- The refusal time is formatted like `lastRunNowBlock` in `src/lib/map-grids/run-state.ts`. Reuse its formatter if it is exported; otherwise export it from there.
- Build the shell components in the same step.
- `ToolPageShell` uses `Tabs` styled as links, so the server reads `?tab=`.
- Clients table columns: Client, Status, Last, Next, Mode, actions.
- Empty states:
  - Clients with no rows: "No clients use this tool yet." plus Add clients when allowed.
  - To review: "Nothing waiting for review."
  - History: "Nothing published yet."

- [ ] **Step 5: Run the tests and confirm they pass**

Run the same command. Expected: PASS. Also run `npx tsc --noEmit`.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261222000000_portal_run_now/migration.sql src/lib/tenant/model-paths.ts src/lib/tool-pages src/components/tool-pages
git commit -m "feat(tools): shared tool-page kit and agency Run now limit"
```

---

### Task 2: GBP shared write helpers

Moves every GBP write out of `src/actions/gbp.ts` / `gbp-posts.ts` into lib helpers that take a `db`, so team and portal share one path. Fixes the spec §6.3 gap: `gbp-posts.ts` has no feature check.

**Files:**
- Create: `src/lib/gbp/post-actions.ts`, `src/lib/gbp/reply-actions.ts`
- Modify: `src/lib/gbp/config.ts`, `src/actions/gbp.ts`, `src/actions/gbp-posts.ts`
- Test: `src/lib/gbp/__tests__/post-actions.test.ts`, `src/lib/gbp/__tests__/reply-actions.test.ts`, `src/lib/gbp/__tests__/config.test.ts`

**Interfaces:**
- Produces (`GbpDb` is a structural type like `MapGridDb` in `src/lib/map-grids/manage.ts`, covering `gbpPost`, `gbpReviewRecord`, `gbpAutomationConfig`; both `prisma` and `tenantDb(agencyId)` satisfy it):
  - `approveGbpPostWith(db: GbpDb, postId: string, userId: string): Promise<ActionResult>`
  - `editGbpPostWith(db, postId, patch: { body?: string; ctaType?: string | null; ctaUrl?: string | null }): Promise<ActionResult>`
  - `discardGbpPostWith(db, postId): Promise<ActionResult>`
  - `regenerateGbpPostWith(db, postId): Promise<ActionResult>`
  - `draftGbpReplyWith(db, reviewId): Promise<{ text: string } | { error: string }>`
  - `postGbpReplyWith(db, reviewId, text, userId): Promise<{ ok: true } | { error: string }>`
  - `discardGbpReplyDraftWith(db, reviewId): Promise<{ ok: true } | { error: string }>` (new: DRAFTED → NONE, clears `draftText`/`draftedAt`, no Google call)
  - `deleteGbpReplyWith(db, reviewId): Promise<{ ok: true } | { error: string }>`
  - `GBP_AGENCY_FIELDS: readonly (keyof GbpConfigInput)[]`: the spec §6.2 agency list (`enabled, monitorEnabled, replyMode, autoPostMinStars, signature, replyInstructions, alertsEnabled, notifyDiscord, notifyInApp, notifyEmail, notifyWhatsapp, negativeThreshold, timezone, postsEnabled, postAutoPublish, postContentStrategy, postCadence, postCtaType, postCtaUrl, postInstructions, postTopics`). Not `postDriveFolderId`.
  - `updateGbpConfigWith(db, clientAccountId, patch, allowed: readonly (keyof GbpConfigInput)[]): Promise<{ ok: true } | { error: string }>`
- `ActionResult` moves from `gbp-posts.ts` to `post-actions.ts` and is re-exported.

- [ ] **Step 1: Write the failing tests**

```ts
it("approves a queued post once; a second approve is refused", async () => {
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).toHaveBeenCalledTimes(1);
});
it("returns Not found when the db can't see the post (another agency)", async () => {
  expect(await approveGbpPostWith(emptyDb, "p1", "u1")).toEqual({ ok: false, error: "Not found" });
});
it("refuses when the client's agency has tool:gbp off", async () => {
  featureBlockFor.mockResolvedValue("Agency Designs doesn't have Business Profile turned on");
  expect((await approveGbpPostWith(db, "p1", "u1")).ok).toBe(false);
});
it("discards a reply draft without calling Google", async () => {
  expect(await discardGbpReplyDraftWith(db, "r1")).toEqual({ ok: true });
  expect(db.gbpReviewRecord.update).toHaveBeenCalledWith(expect.objectContaining({ data: { replyState: "NONE", draftText: null, draftedAt: null } }));
  expect(deleteReply).not.toHaveBeenCalled();
});
it("drops fields outside the allowed list", async () => {
  await updateGbpConfigWith(db, "c1", { replyMode: "AUTO_DRAFT", postDriveFolderId: "x" } as never, GBP_AGENCY_FIELDS);
  expect(updateData()).toEqual({ replyMode: "AUTO_DRAFT" });
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest --testPathIgnorePatterns '\\node_modules\\' --testPathPatterns lib/gbp/__tests__/(post|reply)-actions|lib/gbp/__tests__/config`. Expected: FAIL.

- [ ] **Step 3: Implement the helpers by moving the bodies out of the actions**

- Each helper first loads its record through `db.<model>.findFirst({ where: { id } })` → `"Not found"` when null. Then it checks `featureBlockFor(record.clientAccountId, ["tool:gbp"], "Business Profile")`. Then it runs the existing logic:
  - the `updateMany` claim with revert-on-failure for approve;
  - `isGbpConfigured` / `locationUsableByClient` before Google calls.
- `updateMany` returning 0 → `"Already handled"`.
- `updateGbpConfigWith` uses `pickGbpConfigPatch` and then keeps only `allowed` keys. It keeps the `Prisma.JsonNull` mapping that is in `updateGbpConfig` today.

- [ ] **Step 4: Refactor the team actions to call the helpers with `prisma`**

- `updateGbpConfig` passes all fields: `GBP_TEAM_FIELDS = [...GBP_AGENCY_FIELDS, "postDriveFolderId"]`.
- Return shapes stay unchanged, so `GbpManagerView` keeps working.
- Run the existing GBP action tests: `--testPathPatterns gbp`. Expected: PASS.

- [ ] **Step 5: Run the new tests and confirm they pass, then run `npx tsc --noEmit`**

- [ ] **Step 6: Commit**

```bash
git add src/lib/gbp src/actions/gbp.ts src/actions/gbp-posts.ts
git commit -m "refactor(gbp): one write path for posts, replies and settings"
```

---

### Task 3: Business Profile portal page

**Files:**
- Create: `src/lib/tool-pages/gbp.ts`, `src/actions/portal-tools/gbp.ts`, `src/app/(portal)/portal/tools/gbp/page.tsx`, `src/components/tool-pages/gbp/{GbpReviewQueue,GbpHistory,GbpClientSettingsSheet}.tsx`
- Modify: `src/components/portal/portal-tool-pages.ts` (append `{ feature: "tool:gbp", title: "Business Profile", href: "/portal/tools/gbp", icon: Star }`), `src/components/tools/gbp/GbpManagerView.tsx` (move `SettingsTab` and `PostCard` into `src/components/tool-pages/gbp/` and import them back; they take `actions` and `host` props), `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/lib/tool-pages/__tests__/gbp.test.ts`, `src/actions/__tests__/portal-tools-gbp.test.ts`, `src/app/(portal)/portal/tools/__tests__/gbp-page.test.ts`

**Interfaces:**
- Consumes: Task 1 kit, Task 2 helpers, `portalMayRunNow`, `syncGbpReviewsForClient(clientAccountId)`.
- Produces:
  - `loadGbpPage(agencyId: string, tab: ToolTab, page: number, opts: { rawErrors: boolean }): Promise<GbpPageData>`, where `GbpPageData = { counts: { review: number; clients: number; history: number }; review?: Paged<GbpReviewItem>; clients?: Paged<ToolClientRow>; history?: Paged<GbpHistoryItem>; candidates: { id: string; businessName: string }[] }`.
  - `GbpReviewItem = { kind: "post"; id; clientAccountId; businessName; body; imageUrl; createdAt } | { kind: "reply"; id; clientAccountId; businessName; reviewer; starRating; comment; draftText; createdAt }`.
  - `GbpHistoryItem = { kind: "post" | "reply"; id; businessName; text; at: string; url: string | null; error: string | null }`.
  - `gbpCounts(agencyIds: string[] | "all"): Promise<ToolCounts[]>`.
  - Portal actions, all `Promise<{ ok: true } | { ok: false; error: string }>`: `approvePortalGbpPost(postId)`, `editPortalGbpPost(postId, patch)`, `discardPortalGbpPost(postId)`, `regeneratePortalGbpPost(postId)`, `postPortalGbpReply(reviewId, text)`, `discardPortalGbpReply(reviewId)`, `savePortalGbpSettings(clientAccountId, patch)`, `learnPortalGbpVoice(clientAccountId)` (returns the `learnGbpReplyVoice` shape), `addPortalGbpClients(clientIds: string[])` (creates or enables configs), `runPortalGbpNow(clientAccountId)`.

GBP definitions (decided here):
- **Clients**: ACTIVE clients of the agency.
  - Status `setup` when the client has no active `GOOGLE_GBP` id, or `isGbpConfigured({clientAccountId})` is false.
    - `fixHref` = `/portal/clients/<id>?tab=setup` when the id is missing, else `/portal/settings?tab=accounts`.
  - `problem` when enabled and a `GbpPost` is FAILED in the last 7 days. The problem text is "A post failed to publish".
  - `on` when `enabled`; `off` otherwise.
  - last = latest of post `publishedAt` / reply `postedAt`; next = `nextPostAt` when `postsEnabled`.
  - mode = `{MANUAL:"Replies by hand", AUTO_DRAFT:"Drafts replies", AUTO_POST:"Posts replies ≥ N★"}[replyMode]` + `" · posts need approval"` when `postsEnabled && !postAutoPublish`.
- **To review**: `GbpPost` QUEUED, plus `GbpReviewRecord` DRAFTED, newest first.
- **History**: `GbpPost` PUBLISHED / FAILED and replies POSTED. The URL is `googlePostName`'s public link when present.
- **Add clients**: ACTIVE agency clients without an enabled config.
- **Run now** = `syncGbpReviewsForClient` (it fetches new reviews; drafts follow on the next auto-draft tick). Gated by `portalMayRunNow` and `takeAgencyRunNow`.

- [ ] **Step 1: Write the failing tests**

```ts
// portal-tools-gbp.test.ts — two agencies A, B; agency user of B
it("agency B can't approve agency A's post", async () => {
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Not found" });
});
it("MEMBER is refused", async () => {
  asTeam("MEMBER");
  expect(await approvePortalGbpPost(postOfA)).toEqual({ ok: false, error: "Only admins and managers can change this" });
});
it("refuses every action when tool:gbp is off", async () => {
  features(A, []);
  for (const r of await Promise.all([approvePortalGbpPost(postOfA), savePortalGbpSettings(clientOfA, { enabled: true }), runPortalGbpNow(clientOfA)])) expect(r.ok).toBe(false);
});
it("ignores team-only fields", async () => {
  await savePortalGbpSettings(clientOfA, { signature: "— Team", postDriveFolderId: "x" } as never);
  expect(savedPatch()).toEqual({ signature: "— Team" });
});
it("Run now: refused without run:gbp, allowed once per 24 h with it, team viewer unlimited", async () => {
  expect(await runPortalGbpNow(clientOfA)).toEqual({ ok: false, error: "Ask your account manager to run this." });
  features(A, ["tool:gbp", "run:gbp"]);
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(false);
  asTeam("ADMIN"); expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
  expect((await runPortalGbpNow(clientOfA)).ok).toBe(true);
});
it("agency B's run:gbp doesn't let B run A's client", async () => { /* B has run:gbp */ expect(await runPortalGbpNow(clientOfA)).toEqual({ ok: false, error: "Not found" }); });
it("two approvals of the same post: second is Already handled", async () => { /* Review Focus 1 */ });
it("no payload contains the grey account address", async () => {
  expect(JSON.stringify(await loadGbpPage(A, "clients", 1, { rawErrors: false }))).not.toContain("info@team.marketing");
});
```

```ts
// gbp.test.ts (reader)
it("hides raw post errors from agency users", async () => {
  const d = await loadGbpPage(A, "history", 1, { rawErrors: false });
  expect(d.history!.items[0].error).toBe("Publishing failed. Try again, or ask your account manager.");
  expect((await loadGbpPage(A, "history", 1, { rawErrors: true })).history!.items[0].error).toBe("403 PERMISSION_DENIED location");
});
it("only lists the agency's ACTIVE clients, problem first", async () => { /* expect names order + no cancelled client */ });
it("gbpCounts groups by agency", async () => { expect(await gbpCounts("all")).toEqual([{ agencyId: A, on: 1, setup: 1, problem: 1, review: 2 }, { agencyId: B, on: 0, setup: 1, problem: 0, review: 0 }]); });
```

```ts
// gbp-page.test.ts
it("renders FeatureNotEnabled when tool:gbp is off", …);
it("hides Run now for an agency user without run:gbp and shows it for the team", …);
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `--testPathPatterns "tool-pages/__tests__/gbp|portal-tools-gbp|gbp-page"`. Expected: FAIL.

- [ ] **Step 3: Implement the reader**

- Reads go through `tenantDb(agencyId)` for GBP models and clients.
- `externalIdsByClient("GOOGLE_GBP", ids)` gives location counts.
- `gbpCounts` uses `prisma` with `groupBy` / `count` per status, plus `featureClientWhere("tool:gbp")`. It is a team-only reader and is never imported by portal code.

- [ ] **Step 4: Implement the portal actions**

- Use the guard order from Global Constraints, with `tenantDb(me.agencyId)` passed to the Task 2 helpers.
- Settings are validated with a Zod schema built from `GBP_AGENCY_FIELDS` (`.strip()`).
- `revalidatePath("/portal/tools/gbp")`.
- Add every write to `portal-write-guard.test.ts`.

- [ ] **Step 5: Implement the page and the nav entry**

- `searchParams.tab` defaults to `review` when there are items to review, else `clients`.
- Rows open the settings sheet, which reuses `SettingsTab` with portal `actions` and hides `postDriveFolderId` when `host="portal"`.
- Review items reuse `PostCard`.
- The team viewer renders `host="team"` with `inPortal`, so team-only fields show.

- [ ] **Step 6: Run the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS / clean.**

- [ ] **Step 7: Browser check**

Open `/portal/tools/gbp` as the team viewer (agency picked) in light and dark:
- approve a queued post on a canary client;
- open settings;
- page 2 when there are more than 50 rows.

`OUTBOUND_MODE=off` must refuse the Google publish with the plain message.

- [ ] **Step 8: Commit**

```bash
git add src/lib/tool-pages/gbp.ts src/actions/portal-tools/gbp.ts "src/app/(portal)/portal/tools/gbp" src/components/tool-pages/gbp src/components/tools/gbp/GbpManagerView.tsx src/components/portal/portal-tool-pages.ts src/actions/__tests__ src/lib/tool-pages/__tests__ "src/app/(portal)/portal/tools/__tests__"
git commit -m "feat(tools): Business Profile page in the agency portal"
```

---

### Task 4: LSA ownership and shared write helpers

LSA models stay in `PLATFORM_ONLY_MODELS` (keyed by Ads customer id). Ownership is proven through `ClientDataSourceId` (`GOOGLE_ADS`). Fixes the spec §6.3 gaps: `getLsaConfig` / `upsertLsaConfig` have no feature or client check, and `upsertLsaConfig` resets omitted booleans (`callTranscription`, `portalSyncEnabled`, `rateMessageAnalysis`, `rateCallAnalysis`).

**Files:**
- Create: `src/lib/lsa/config-write.ts`, `src/lib/lsa/lead-actions.ts`
- Modify: `src/lib/lsa/clients.ts`, `src/actions/lsa-automation.ts`
- Test: `src/lib/lsa/__tests__/owned.test.ts`, `src/lib/lsa/__tests__/config-write.test.ts`, `src/lib/lsa/__tests__/lead-actions.test.ts`

**Interfaces:**
- Produces:
  - `ownedLsaCustomer(agencyId: string, lsaCustomerId: string): Promise<{ clientAccountId: string; businessName: string } | null>`. It uses `lsaClientRowFor` and compares digits (`lsaDigits`). It returns null when the id isn't linked to an ACTIVE client of that agency, or the agency lacks `tool:lsa`.
  - `LSA_AGENCY_FIELDS`: `enabled, businessName, businessInfo, replyInstructions, initialTemplate, followups, afterHoursTemplate, noPhoneTemplate, businessHours, timezone, alertsEnabled, sensitivity, notifyWhatsapp, rateInstructions, autoRateEnabled, autoRateAutoSubmit, weeklyReportEnabled`.
  - `LSA_TEAM_FIELDS = [...LSA_AGENCY_FIELDS, "portalSyncEnabled", "callTranscription", "rateMessageAnalysis", "rateCallAnalysis"]`.
  - `lsaConfigPatchSchema`: the existing `configSchema` made `.partial()`, plus `enabled: z.boolean()` and `sensitivity: z.number().int().min(0).max(100)`.
  - `saveLsaConfig(lsaCustomerId: string, patch: Partial<LsaConfigPatch>, allowed: readonly string[]): Promise<{ ok: true } | { error: string }>`. Merge semantics: an omitted key keeps its stored value. On create, `initialTemplate` is required.
  - `setLsaLeadStatusWith(lsaCustomerId, leadId, status: "BOOKED" | "ARCHIVED" | "NEW")`, `sendLsaReplyWith(lsaCustomerId, leadId, text, userId)`, `dismissLsaProposalWith(lsaCustomerId, leadId)` (claim: `updateMany where ratingDismissedAt null and feedbackSubmitted false`; 0 → `"Already handled"`), `submitLsaProposalWith(lsaCustomerId, leadId)` (wraps `submitRatingOnce`; `alreadySubmitted` → `"Already handled"`). Each one checks `lead.lsaCustomerId` digits match, else `"Not found"`.

- [ ] **Step 1: Write the failing tests**

```ts
it("owns only ids linked to the agency's active clients", async () => {
  expect(await ownedLsaCustomer(A, "123-456-7890")).toEqual({ clientAccountId: "cA", businessName: "Acme" });
  expect(await ownedLsaCustomer(A, "1234567890")).not.toBeNull();     // digits compare
  expect(await ownedLsaCustomer(B, "123-456-7890")).toBeNull();
  expect(await ownedLsaCustomer(A, "999")).toBeNull();                 // config exists, id unlinked (Review Focus 4)
});
it("a partial save keeps team-only fields", async () => {
  stored({ callTranscription: true, portalSyncEnabled: true, initialTemplate: "Hi" });
  await saveLsaConfig("123", { replyInstructions: "Be brief", callTranscription: false } as never, LSA_AGENCY_FIELDS);
  expect(upsertedUpdate()).toEqual({ replyInstructions: "Be brief" });
});
it("dismissing twice: second is Already handled", …);
it("a lead of another customer id is Not found", …);
```

- [ ] **Step 2: Run them and confirm they fail**

`--testPathPatterns lib/lsa/__tests__/(owned|config-write|lead-actions)`

- [ ] **Step 3: Implement, moving the inline bodies out of `lsa-automation.ts`**

- [ ] **Step 4: Refactor the team actions**

- `upsertLsaConfig` → `saveLsaConfig(..., LSA_TEAM_FIELDS)`, now merging.
- `getLsaConfig` / `upsertLsaConfig` gain `requireActiveLsaClient`.
- `markClientLsaLead`, `sendClientLsaReply`, `dismissClientLsaProposal` and `submitClientLsaRating` call the new helpers.
- Run `--testPathPatterns lsa`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/lsa src/actions/lsa-automation.ts
git commit -m "refactor(lsa): one write path, prove the client, keep team-only settings on save"
```

---

### Task 5: Local Services Ads portal page

**Files:**
- Create: `src/lib/tool-pages/lsa.ts`, `src/actions/portal-tools/lsa.ts`, `src/app/(portal)/portal/tools/lsa/page.tsx`, `src/app/(portal)/portal/tools/lsa/[lsaCustomerId]/page.tsx`, `src/app/(portal)/portal/tools/lsa/[lsaCustomerId]/leads/[leadId]/page.tsx`, `src/components/tool-pages/lsa/LsaProposalQueue.tsx`
- Modify:
  - `src/components/tools/lsa/ClientLeadsView.tsx` and `LeadDetailView.tsx`: they take an `actions: LsaLeadActions` prop and a `basePath` (`/tools/lsa` or `/portal/tools/lsa`) instead of importing team actions.
  - The config dialog in `LsaAutomationView.tsx`: move it into `src/components/tool-pages/lsa/LsaConfigDialog.tsx` with `host` + `actions`; it hides `portalSyncEnabled` / `callTranscription` in portal mode.
  - `portal-tool-pages.ts` (append `{ feature: "tool:lsa", title: "Local Services Ads", href: "/portal/tools/lsa", icon: Megaphone }`).
  - `portal-write-guard.test.ts`.
- Test: `src/lib/tool-pages/__tests__/lsa.test.ts`, `src/actions/__tests__/portal-tools-lsa.test.ts`

**Interfaces:**
- Consumes: Task 4 helpers, `lsaClientRows()`, `syncClientLeads`, `analyzeLeadsForCustomer`.
- Produces:
  - `LsaLeadActions = { load(); thread(leadId); detail(leadId); markRead(); reply(leadId, text); setStatus(leadId, s); submitProposal(leadId); dismissProposal(leadId); submitFeedback(leadId, rating, reason?) }`, all bound to one `lsaCustomerId`.
  - `loadLsaPage(agencyId, tab, page, opts)` (same shape as GBP: `ToolClientRow.rowKey = lsaCustomerId`, one row per linked id).
  - `lsaCounts(agencyIds | "all")`.
  - Portal actions:
    - `listPortalLsaLeads(lsaCustomerId)`, `getPortalLsaLead(lsaCustomerId, leadId)`;
    - `markPortalLsaRead`, `sendPortalLsaReply`, `setPortalLsaLeadStatus`, `submitPortalLsaProposal`, `dismissPortalLsaProposal`, `submitPortalLsaFeedback`;
    - `savePortalLsaSettings(lsaCustomerId, patch)`, `addPortalLsaClients(lsaCustomerIds: string[])` (creates disabled configs from a template; the agency finishes `initialTemplate` in settings);
    - `runPortalLsaNow(lsaCustomerId)` (`syncClientLeads` + `analyzeLeadsForCustomer`; the limiter is keyed by the owning `clientAccountId`).

LSA definitions:
- **Clients**: one row per linked Ads id.
  - `setup` when there is no config or `lsaClientRow.ready` is false. Fix: `/portal/settings?tab=accounts` when there is no login, else the row's settings.
  - `problem` when enabled and `ready` is false. The problem text is "Can't reach this Local Services account".
  - last = max `LsaLead.lastSyncedAt`; next = `"Every 10 min"` when enabled.
  - mode = `"Auto-reply"` + `" · rates leads"` when `autoRateEnabled`.
- **To review**: proposals (`ratingProposal` not null, `ratingDismissedAt` null, `feedbackSubmitted` false) across the agency's owned ids.
- **History**: submitted ratings (`feedbackSubmitted` true; time is `updatedAt`) and OUTBOUND messages with source AUTO_REPLY / FOLLOWUP / MANUAL, newest first.
- The leads inbox is `/portal/tools/lsa/<id>`, a "Leads" link on each client row.

- [ ] **Step 1: Write the failing tests**

They mirror Task 3's action tests, with lead ids and customer ids. Add:

```ts
it("a lead id from agency A under B's customer id is Not found", …);
it("savePortalLsaSettings keeps callTranscription", …);
it("two submits of one proposal: second is Already handled", …); // Review Focus 1
```

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the reader, actions, pages and component props.** Team pages keep working with the team actions passed in.
- [ ] **Step 4: Run the tests, tsc and lint. Expected: PASS / clean.**
- [ ] **Step 5: Browser check of `/portal/tools/lsa` (review, clients, a lead thread) in light and dark mode.**
- [ ] **Step 6: Commit**

```bash
git add src/lib/tool-pages/lsa.ts src/actions/portal-tools/lsa.ts "src/app/(portal)/portal/tools/lsa" src/components/tool-pages/lsa src/components/tools/lsa src/components/portal/portal-tool-pages.ts src/actions/__tests__ src/lib/tool-pages/__tests__
git commit -m "feat(tools): Local Services Ads page in the agency portal"
```

---

### Task 6: Content shared write helpers

**Files:**
- Create: `src/lib/blog/topic-actions.ts`, `src/lib/blog/post-review.ts`, `src/lib/blog/research/reject.ts`, `src/lib/automations/enrollment.ts`
- Modify: `src/lib/blog/config.ts` (`BlogConfigInput` gains `location?: string | null`, `seoSheetId?: string | null`), `src/actions/blog.ts`, `src/actions/blog-research.ts`, `src/actions/automations.ts`
- Test: `src/lib/blog/__tests__/topic-actions.test.ts`, `src/lib/blog/__tests__/post-review.test.ts`, `src/lib/blog/__tests__/config.test.ts`, `src/lib/automations/__tests__/enrollment.test.ts`

**Interfaces:**
- Produces (`BlogDb` is a structural type over `blogTopic`, `blogPost`, `blogKeywordResearch`, `blogAutomationConfig`):
  - `addBlogTopicWith(db, clientAccountId, input: { topic: string; keyword?: string; notes?: string }, userId)`
  - `moveBlogTopicWith(db, topicId, direction: "up" | "down")`
  - `deleteBlogTopicWith(db, topicId)`
  - `setBlogTopicParkedWith(db, topicId, parked: boolean)` (new: QUEUED ↔ PARKED; USED refused)
  - `updateBlogDraftWith(db, postId, patch)`, `rejectBlogPostWith(db, postId, note, userId)`
  - `rejectResearchWith(db, researchId, note, userId)`
  - All return `{ ok: true } | { ok: false; error: string }`; a record the db can't see → `"Not found"`.
- `BLOG_AGENCY_FIELDS`: `autoPublish, channels, wpSiteUrl, wpUsername, wpAppPassword, wpCategoryId, location, localAreas, approveTopicsFirst, deliverToDrive, design, seoSheetId, youtubeChannel`.
- `updateBlogConfigWith(db, clientAccountId, input: BlogConfigInput, allowed: readonly (keyof BlogConfigInput)[])`. `cadence` and `makeDueNow` are team only.
- `setEnrollment(automationKey: string, clientAccountId: string, enabled: boolean): Promise<{ ok: true } | { ok: false; error: string }>`. It is moved from `setAutomationClientEnrollment` and keeps the `clientHasFeature(automationFeature(key))` check when enabling.
- Approve is the existing `publishBlogTargets(id, targets, { userId })`, and research approve is the existing `approveResearch(id, keywords, userId)`. The portal checks ownership through `tenantDb` before calling them.

- [ ] **Step 1: Write the failing tests**

```ts
it("parks and unparks a topic; a USED topic is refused", …);
it("drops cadence from an agency patch and never returns the WordPress password", async () => {
  await updateBlogConfigWith(db, "c1", { cadence: "WEEKLY", autoPublish: true, wpAppPassword: "s3cret" }, BLOG_AGENCY_FIELDS);
  expect(updateData()).toEqual({ autoPublish: true, wpAppPasswordEnc: expect.any(String) });
});
it("saves location and seoSheetId", …);
it("setEnrollment refuses enabling when the automation feature is off", …);
```

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement by moving the inline bodies out of the actions.** The team actions call the helpers with `prisma` and `BLOG_TEAM_FIELDS = [...BLOG_AGENCY_FIELDS, "cadence", "makeDueNow"]`.
- [ ] **Step 4: Run `--testPathPatterns "blog|automations"`. Expected: PASS. Then run tsc.**
- [ ] **Step 5: Commit**

```bash
git add src/lib/blog src/lib/automations/enrollment.ts src/actions/blog.ts src/actions/blog-research.ts src/actions/automations.ts
git commit -m "refactor(content): one write path for topics, drafts, research and settings"
```

---

### Task 7: Content portal page

**Files:**
- Create: `src/lib/tool-pages/content.ts`, `src/actions/portal-tools/content.ts`, `src/app/(portal)/portal/tools/content/page.tsx`, `src/components/tool-pages/content/{ContentReviewQueue,ContentClientSheet}.tsx`
- Modify:
  - `BlogPostPanel.tsx`, `ChooseIdeasDialog.tsx`, `KeywordsView.tsx`: add an `actions` prop and `host`. In portal mode, `reviewNotes`, writing rules and model controls are hidden.
  - `portal-tool-pages.ts` (`{ feature: "tool:content", title: "Content", href: "/portal/tools/content", icon: Newspaper }`).
  - `portal-write-guard.test.ts`.
- Test: `src/lib/tool-pages/__tests__/content.test.ts`, `src/actions/__tests__/portal-tools-content.test.ts`

**Interfaces:**
- Consumes: Task 6 helpers, `publishBlogTargets`, `approveResearch`, `startBlogRun`, `readinessOf`, `setEnrollment`.
- Produces:
  - `loadContentPage(agencyId, tab, page, opts)`, `contentCounts(agencyIds | "all")`.
  - Portal actions:
    - `getPortalBlogPost(postId)`, `updatePortalBlogDraft`, `publishPortalBlogPost(postId, targets)`, `rejectPortalBlogPost(postId, note)`;
    - `approvePortalResearch(researchId, keywords)`, `rejectPortalResearch(researchId, note)`;
    - `addPortalBlogTopic`, `movePortalBlogTopic`, `deletePortalBlogTopic`, `setPortalBlogTopicParked`;
    - `savePortalBlogSettings(clientAccountId, input)` (returns `hasWpPassword: boolean`, never the password);
    - `enrolPortalContentClients(clientIds: string[], enabled: boolean)` (team ADMIN / MANAGER only; an agency user gets `"Ask your account manager to add clients."`);
    - `runPortalContentNow(clientAccountId)` (`startBlogRun(id, { kind: "WRITE_NEXT" }, userId)`, needs `automation:blog-social`).

Content definitions:
- **Clients** = clients with an enabled `AutomationClient` for `blog-social`.
  - `setup` when `readinessOf(client)` is not ready. The fix link goes to the client's settings sheet.
  - `problem` when the latest `BlogContentRun` or a `BlogPost` in the last 7 days is FAILED.
  - last = latest `BlogContentRun.createdAt`; next = `nextDueAt`.
  - mode = cadence label + `" · auto-publish"` or `" · you approve"`.
- **To review** = `BlogPost` PENDING_APPROVAL / CHANGES_REQUESTED plus `BlogKeywordResearch` PENDING_APPROVAL.
- **History** = PUBLISHED / PARTIAL / FAILED posts with `wpUrl`.
- When the tool is on but `automation:blog-social` is off: `automationOff` on the shell, and Run now and enrol are refused.

- [ ] **Step 1: Write the failing tests**

They follow Task 3's patterns. Add:

```ts
it("agency user can't enrol; team ADMIN can", async () => {
  expect(await enrolPortalContentClients([clientOfA], true)).toEqual({ ok: false, error: "Ask your account manager to add clients." });
  asTeam("ADMIN"); expect((await enrolPortalContentClients([clientOfA], true)).ok).toBe(true);
});
it("Run now refused when automation:blog-social is off, review still works", …);
it("no payload contains wpAppPassword or wpAppPasswordEnc", async () => {
  expect(JSON.stringify(await loadContentPage(A, "clients", 1, { rawErrors: false }))).not.toMatch(/wpAppPassword/);
});
```

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the reader, actions, page and component props.**
- [ ] **Step 4: Run the tests, tsc and lint.**
- [ ] **Step 5: Browser check (light and dark): review a draft, approve keyword research, reorder a topic.**
- [ ] **Step 6: Commit**

```bash
git add src/lib/tool-pages/content.ts src/actions/portal-tools/content.ts "src/app/(portal)/portal/tools/content" src/components/tool-pages/content src/components/tools/content src/components/portal/portal-tool-pages.ts src/actions/__tests__ src/lib/tool-pages/__tests__
git commit -m "feat(tools): Content page in the agency portal"
```

---

### Task 8: SEO Fixes helpers and portal page

**Files:**
- Create: `src/lib/seo-autopilot/fix-actions.ts`, `src/lib/tool-pages/seo-fixes.ts`, `src/actions/portal-tools/seo-fixes.ts`, `src/app/(portal)/portal/tools/seo-fixes/page.tsx`
- Modify:
  - `src/actions/seo-fixes.ts` (it calls the helpers with `prisma`).
  - `FixPanel.tsx` and `SkipDialog.tsx` take `actions`. Cap and daily-cap controls are hidden in portal mode.
  - `portal-tool-pages.ts` (`{ feature: "tool:seo-fixes", title: "SEO Fixes", href: "/portal/tools/seo-fixes", icon: Wrench }`).
  - `portal-write-guard.test.ts`.
- Test: `src/lib/seo-autopilot/__tests__/fix-actions.test.ts`, `src/actions/__tests__/portal-tools-seo-fixes.test.ts`

**Interfaces:**
- Produces:
  - `markSeoFixDoneWith(db, fixId, userId)`, `skipSeoFixWith(db, fixId, reason: SeoSkipReason, note?)`, `reopenSeoFixWith(db, fixId)`, `setSeoFixEnabledWith(db, clientAccountId, enabled)`. All return `{ ok: boolean; message: string }` as today. A fix the db can't see → `{ ok: false, message: "Not found" }`.
  - `loadSeoFixesPage(agencyId, tab, page, opts)`, `seoFixesCounts(agencyIds | "all")`.
  - Portal actions: `getPortalSeoFix(fixId)`, `markPortalSeoFixDone`, `skipPortalSeoFix`, `reopenPortalSeoFix`, `setPortalSeoFixEnabled(clientAccountId, enabled)`, `runPortalSeoScanNow(clientAccountId)` (`startSeoScan({ trigger: "MANUAL" })`, needs `automation:seo-autopilot`).

SEO Fixes definitions:
- Enrolment in code is `SeoFixConfig.enabled` (default true), not `AutomationClient`. Ruling: the agency may switch a client's `enabled` (spec §6.2 lists it as an agency edit). There is no Add clients for SEO Fixes: every ACTIVE client with the feature is listed.
- **Clients**:
  - `setup` when the client has no Search Console id (`GOOGLE_GSC`);
  - `problem` when the latest `SeoScan` is FAILED (text "The last scan failed");
  - last = `lastScanAt`; next = the `seo-autopilot` Automation's `nextRunAt` (a catalog read);
  - mode = `"Up to N fixes a week"` (cap).
- **To review** = `SeoFix` OPEN.
- **History** = DONE (with `liveCheck`) and SKIPPED.
- Known limitation to state in the page's empty state and to Jom: `autopilotClients()` still requires `magnetClientId`, and `markSeoFixDone` reads magnet page metrics. Scheduled scans and baselines don't run for platform clients until that is moved to `analytics_*`. This is out of scope here and listed in the hand-off.

- [ ] **Step 1: Write the failing tests** (cross-agency, MEMBER, feature off, cap not writable from the portal, Run now key and 24 h, and agency B can't skip A's fix).
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the helpers, then the team action refactor, then the reader, actions and page.**
- [ ] **Step 4: Run `--testPathPatterns "seo"`, tsc and lint.**
- [ ] **Step 5: Browser check in light and dark mode.**
- [ ] **Step 6: Commit**

```bash
git add src/lib/seo-autopilot/fix-actions.ts src/lib/tool-pages/seo-fixes.ts src/actions/seo-fixes.ts src/actions/portal-tools/seo-fixes.ts "src/app/(portal)/portal/tools/seo-fixes" src/components/tools/seo-fixes src/components/portal/portal-tool-pages.ts src/actions/__tests__ src/lib/seo-autopilot/__tests__
git commit -m "feat(tools): SEO Fixes page in the agency portal"
```

---

### Task 9: Map grids portal page

The grid actions already exist (`src/actions/portal-map-grids.ts`, with Run now gated by `run:map-grids`). This page lists every client's grids.

**Files:**
- Create: `src/lib/tool-pages/map-grids.ts`, `src/app/(portal)/portal/tools/map-grids/page.tsx`
- Modify: `portal-tool-pages.ts` (`{ feature: "tool:map-grids", title: "Map grids", href: "/portal/tools/map-grids", icon: Grid3x3 }`)
- Test: `src/lib/tool-pages/__tests__/map-grids.test.ts`

**Interfaces:**
- Produces: `loadMapGridsPage(agencyId, tab: "clients" | "history", page, opts)` and `mapGridsCounts(agencyIds | "all")` (`review` is always 0).

Definitions:
- No To review tab: the shell gets `counts.review = null` and hides it.
- **Clients**: one row per client with grids:
  - `setup` when the client has none;
  - `problem` when an active grid's latest run is FAILED;
  - last = latest `ranAt`; next = earliest `nextRunAt`;
  - mode = `"N grids"`.
- Expanding a row renders the existing `MapGridPanel` with the six portal actions bound to that client (same props as the client page).
- **History** = `MapGridRun` DONE / FAILED, newest first.
- Add clients = the row's "Set up a grid" (opens `MapGridPanel`'s setup form).

- [ ] **Step 1: Write the failing tests** (agency scoping, FAILED → problem, history paging).
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement.** `ToolPageShell` accepts `counts.review: number | null`; null hides the tab.
- [ ] **Step 4: Run the tests, tsc and lint, then do a browser check.**
- [ ] **Step 5: Commit**

```bash
git add src/lib/tool-pages/map-grids.ts "src/app/(portal)/portal/tools/map-grids" src/components/tool-pages/ToolPageShell.tsx src/components/portal/portal-tool-pages.ts src/lib/tool-pages/__tests__
git commit -m "feat(tools): Map grids page in the agency portal"
```

---

### Task 10: Team tool overviews

Spec §6.5. Replaces the team's `/tools/{gbp,lsa,content,seo-fixes}` pages.

**Files:**
- Create: `src/components/tool-pages/ToolOverview.tsx`, `src/app/(dashboard)/admin/agencies/[agencyId]/tools/[tool]/route.ts`, `src/lib/tool-pages/overview.ts`, `src/app/(dashboard)/tools/gbp/unlinked/page.tsx`
- Modify: `src/app/(dashboard)/tools/{gbp,lsa,content,seo-fixes}/page.tsx`
- Delete: `src/app/(dashboard)/tools/lsa/[lsaCustomerId]/page.tsx` and `.../leads/[leadId]/page.tsx` (replaced by a redirect to the owning agency's portal page via the new route)
- Test: `src/lib/tool-pages/__tests__/overview.test.ts`, `src/app/(dashboard)/tools/__tests__/overview-pages.test.ts`

**Interfaces:**
- Consumes: `gbpCounts`, `lsaCounts`, `contentCounts`, `seoFixesCounts`.
- Produces:
  - `loadToolOverview(tool: ToolKey, scope: AgencyScope): Promise<{ rows: (ToolCounts & { name: string })[]; off: number }>`. Rows are agencies with the tool's feature on, sorted problem > 0 first, then review desc, then name. `off` = agencies with the feature off. The switcher scope limits it to one agency.
  - Route `GET /admin/agencies/<agencyId>/tools/<tool>` → `openAgency(req, agencyId, "/portal/tools/<tool>")`. An unknown tool → 404.

Team-only controls that move (nothing lost):
- GBP: "Sync all" and the unlinked locations table go on the overview header and `/tools/gbp/unlinked` (reusing `UnlinkedLocationsTable` / `BackfillDialog`, moved out of `GbpManagerView`).
- Content: writing rules and models stay reachable from a header link to the existing rules UI.
- SEO Fixes: the daily run cap goes in the overview header (`updateSeoAutopilotDailyCap`, ADMIN only).
- `GbpManagerView` and `LsaAutomationView` are left with no route. Delete them in this task, after confirming with grep that nothing else imports them (`ProjectLsaTab` and the project Content tab use other components).

- [ ] **Step 1: Write the failing tests**

```ts
it("one row per agency with the tool on, problems first, off agencies folded", async () => {
  expect(await loadToolOverview("gbp", null)).toEqual({ rows: [
    { agencyId: B, name: "Glos Digital", on: 0, setup: 4, problem: 1, review: 0 },
    { agencyId: A, name: "Agency Designs", on: 3, setup: 1, problem: 0, review: 4 },
  ], off: 6 });
});
it("the switcher scope limits it to one agency", …);
it("the open route sets the scope and redirects to /portal/tools/gbp", …);
it("an unknown tool is 404", …);
```

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the overview reader, component, route and pages.** Each team page keeps `requireAdminOrManager()` and the `scopeAllowsFeature` gate.
- [ ] **Step 4: Run the full suite (`npm test`), tsc and lint. Expected: PASS / clean.**
- [ ] **Step 5: Browser check of `/tools/gbp` and `/tools/content` in light and dark: a row opens the agency's portal tool page.**
- [ ] **Step 6: Commit**

```bash
git add src/components/tool-pages/ToolOverview.tsx src/lib/tool-pages/overview.ts "src/app/(dashboard)/admin/agencies/[agencyId]/tools" "src/app/(dashboard)/tools" src/components/tools src/lib/tool-pages/__tests__
git commit -m "feat(tools): team tool pages become cross-agency overviews"
```

---

### Task 11: Docs

**Files:**
- Modify: `.claude/rules/agency-portal-settings.md` (or a new `.claude/rules/agency-tool-pages.md` with `paths:` for `src/lib/tool-pages/**`, `src/actions/portal-tools/**`, `src/app/(portal)/portal/tools/**`, `src/components/tool-pages/**`), `CLAUDE.md` feature index row, `.claude/rules/blog.md`, `lsa.md`, `seo-autopilot.md` (one line each: the write helpers and the portal page), `docs/architecture.md` directory map.

- [ ] **Step 1: Write the rules file.** Cover the guard order, the per-tool definitions above (status / last / next / mode / review / history), the Run now limiter, team-only fields, the overview, and the SEO Fixes magnet limitation. Keep it under 40,000 chars.
- [ ] **Step 2: Commit**

```bash
git add .claude/rules CLAUDE.md docs/architecture.md
git commit -m "docs(tools): agency tool pages and team overviews"
```

---

## Calls made in this plan (check these)

- GBP Run now = fetch new reviews for the client (`syncGbpReviewsForClient`); drafts follow on the next 15-minute tick. LSA Run now = sync + analyse leads. Content = write the next post. SEO = a manual scan.
- The 24 h Run now limit is stored in a new `PortalRunNow` table (one small migration), so it survives deploys. Map grids keeps its existing per-grid 24 h limit instead.
- SEO Fixes has no Add clients: every client with the feature is listed and the agency switches `enabled` per client (the code enrols that way, not through `AutomationClient`).
- "Problem" means a failure in the last 7 days (GBP post, Content run/post), the last scan or run failed (SEO, Map grids), or LSA can't reach the account. Logins and setup gaps are "Needs setup", with a Fix link.
- The team's LSA per-account pages are replaced by the portal's (the overview opens the agency first). `GbpManagerView` / `LsaAutomationView` are deleted once nothing routes to them.
- No team overview for Map grids (there is no team page today).
