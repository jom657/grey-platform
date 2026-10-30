# Blog Local Posts (Fooch parity phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Twice weekly cadence, a LOCAL post kind grounded in real local facts with a map footer, and a two-image rule to the Blog & Social automation.

**Architecture:** Pure planning logic (kind alternation, area/service pick, fact matching, LOCAL validation) lives in a new `src/lib/blog/local.ts` with unit tests; a thin loader (`local-context.ts`) feeds it from Prisma, the magnet DB and Drive, and `buildBlogContext` / `submitBlogPost` call it. The map footer is rendered by MagnetOS in the existing template renderer from GBP location metadata. The scheduler gets a `blog-social`-only "due" pre-filter.

**Tech Stack:** Next.js 16, Prisma 7 (Postgres), TypeScript, Jest, zod (MCP tools), shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-10-29-blog-local-posts-design.md`

## Global Constraints

- Migrations are additive (shared prod DB). Write `migration.sql` with the Write tool on a new file, never PowerShell `Set-Content` (BOM → P3018).
- Automations stay independent: scheduler changes are gated on `BLOG_AUTOMATION_KEY` only.
- LOCAL posts never auto-publish in this phase; `approveTopicsFirst` doesn't apply to them.
- Image failures never block a post (existing rule): the two-image rule checks the submission only.
- No new copy uses em/en dashes; US English.
- `SOCIAL_ENABLED` stays `false`.
- Every new/changed UI surface is verified in light + dark mode.
- Commit messages: lowercase prefix (`feat(blog):`), trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage specific files only.

## Review Focus

1. **Area names that are substrings of other words** ("Rye" in "dryer", "Bath" in "bathroom"): matching must be whole-word, case-insensitive. → test in Task 3.
2. **Areas written as "City, ST"** in `serviceArea` ("Tampa, FL"): match on the city part; optimized photo filenames carry `city-st` slugs with hyphens. → test in Task 3.
3. **A client whose last post was a manual Create post**: manual posts must not flip the scheduled alternation. → test in Task 3.
4. **A scheduled LOCAL run where the agent submits without `localFacts`** or with a `ref` not in the context: refused with a fixable error, period not consumed. → test in Task 5.
5. **WordPress strips the map iframe** (no `unfiltered_html`): post still publishes, warning set. → test in Task 6.

---

### Task 1: Schema, cadence, config

**Files:**
- Modify: `prisma/schema.prisma` (enum `BlogCadence`, model `BlogAutomationConfig`, model `BlogPost`, new enum `BlogPostKind`)
- Create: `prisma/migrations/20261029000000_blog_local_posts/migration.sql`
- Modify: `src/lib/blog/config.ts` (`advanceDue`, `BlogConfigInput`, `buildBlogConfigPatch`)
- Test: `src/lib/blog/__tests__/config.test.ts` (create if absent)

**Interfaces:**
- Produces: `BlogCadence.TWICE_WEEKLY`; `enum BlogPostKind { AUTHORITY LOCAL }`; `BlogPost.kind BlogPostKind @default(AUTHORITY)`, `BlogPost.localArea String?`; `BlogAutomationConfig.localAreas String[] @default([])`; `BlogConfigInput.localAreas?: string[]`.

- [ ] **Step 1: Write the failing tests**

```ts
it("TWICE_WEEKLY: a Monday claim is due again before Thursday's run", () => {
  const mon = new Date("2026-11-02T10:05:00Z"); // Mon 18:05 PHT
  const next = advanceDue(mon, "TWICE_WEEKLY", { graceHours: 12 });
  expect(next.getTime()).toBeLessThanOrEqual(new Date("2026-11-05T10:00:00Z").getTime());
  expect(next.getTime()).toBeGreaterThan(mon.getTime());
});
it("TWICE_WEEKLY: a Thursday claim is due again before Monday's run", () => {
  const thu = new Date("2026-11-05T10:05:00Z");
  expect(advanceDue(thu, "TWICE_WEEKLY", { graceHours: 12 }).getTime())
    .toBeLessThanOrEqual(new Date("2026-11-09T10:00:00Z").getTime());
});
it("accepts TWICE_WEEKLY and cleans localAreas", () => {
  expect(buildBlogConfigPatch({ cadence: "TWICE_WEEKLY", localAreas: [" Hyde Park ", "", "hyde park", "Seminole Heights"] }))
    .toMatchObject({ cadence: "TWICE_WEEKLY", localAreas: ["Hyde Park", "Seminole Heights"] });
});
it("rejects more than 40 local areas", () => {
  expect(() => buildBlogConfigPatch({ localAreas: Array.from({ length: 41 }, (_, i) => `A${i}`) })).toThrow(BlogConfigError);
});
```

- [ ] **Step 2: Run, expect FAIL** — `npx jest src/lib/blog/__tests__/config.test.ts`

- [ ] **Step 3: Schema + migration.** Add the enum value, enum, and columns above. Migration SQL: `ALTER TYPE "BlogCadence" ADD VALUE 'TWICE_WEEKLY';`, `CREATE TYPE "BlogPostKind" AS ENUM ('AUTHORITY','LOCAL');`, `ALTER TABLE "BlogPost" ADD COLUMN "kind" "BlogPostKind" NOT NULL DEFAULT 'AUTHORITY', ADD COLUMN "localArea" TEXT;`, `ALTER TABLE "BlogAutomationConfig" ADD COLUMN "localAreas" TEXT[] DEFAULT ARRAY[]::TEXT[];`. Apply with `npx prisma migrate deploy` then `npx prisma generate`.

- [ ] **Step 4: Code.** `advanceDue`: `TWICE_WEEKLY` → `from + 3 * DAY`, same grace subtraction as the others. `buildBlogConfigPatch`: allow `"TWICE_WEEKLY"`; `localAreas` trimmed, empties dropped, case-insensitive dedupe keeping first spelling, each ≤ 80 chars, ≤ 40 items else `BlogConfigError("At most 40 local areas")`.

- [ ] **Step 5: Run, expect PASS**, then `npx tsc --noEmit`.

- [ ] **Step 6: Commit** — `feat(blog): twice weekly cadence + local post schema`

---

### Task 2: Only due clients start a blog run

**Files:**
- Create: `src/lib/blog/due.ts`
- Modify: `src/lib/automations/scheduler.ts:85-93` (after the enrollments query)
- Test: `src/lib/blog/__tests__/due.test.ts`

**Interfaces:**
- Consumes: `isDue`, `isManualRequest` (existing).
- Produces: `filterDueBlogClients<T extends { id: string }>(clients: T[], now: Date): Promise<{ due: T[]; notDue: number }>`.

- [ ] **Step 1: Failing tests** (mock `prisma.blogAutomationConfig.findMany`):

```ts
it("keeps clients with no config, null nextDueAt, past nextDueAt or a live manual request", async () => {
  findMany.mockResolvedValue([
    { clientAccountId: "a", nextDueAt: new Date("2026-11-10"), manualRequestedAt: null },
    { clientAccountId: "b", nextDueAt: null, manualRequestedAt: null },
    { clientAccountId: "c", nextDueAt: new Date("2026-11-01"), manualRequestedAt: null },
    { clientAccountId: "d", nextDueAt: new Date("2026-11-10"), manualRequestedAt: new Date("2026-11-02T09:50:00Z") },
  ]);
  const r = await filterDueBlogClients([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }], new Date("2026-11-02T10:00:00Z"));
  expect(r.due.map((c) => c.id)).toEqual(["b", "c", "d", "e"]);
  expect(r.notDue).toBe(1);
});
```

Plus a scheduler test (or extend an existing one) asserting `runClientOnce` is not called for a not-due client when `automation.key === BLOG_AUTOMATION_KEY`, and that a different key still runs every enrolled client.

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `filterDueBlogClients` (one `findMany` with `clientAccountId: { in }`). In `runAutomation`, when `automation.key === BLOG_AUTOMATION_KEY`, replace `clients` with `due` and push `${notDue} not due` into the summary when `notDue > 0`. Skipped clients count neither as ran nor failed.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(blog): skip not-due clients before starting runs`

---

### Task 3: Local planning (pure)

**Files:**
- Create: `src/lib/blog/local.ts`
- Test: `src/lib/blog/__tests__/local.test.ts`

**Interfaces:**
- Produces:
  - `type PostKind = "AUTHORITY" | "LOCAL"`
  - `nextPostKind(last: { kind: PostKind } | null): PostKind` — caller passes the latest non-rejected, non-manual post.
  - `areaName(area: string): string` — "Tampa, FL" → "Tampa".
  - `mentionsArea(text: string, area: string): boolean` — whole-word, case-insensitive on `areaName(area)`; also matches the hyphen/underscore slug form (`tampa`, `hyde-park`, `hyde_park`).
  - `type AreaFacts = { reviews: { id: string; name: string; text: string }[]; photos: { driveFileId: string; name: string; folder: string }[]; gscQueries: { query: string; impressions: number; position: number }[] }`
  - `factsForArea(area: string, src: AreaFacts): AreaFacts` — filters each list with `mentionsArea` (photos on `folder + " " + name`).
  - `factCount(f: AreaFacts): number`
  - `pickLocalArea(areas: string[], factsByArea: Map<string, AreaFacts>, usedAt: Map<string, Date>): string | null` — only areas with `factCount ≥ 1`; never used first, then oldest use; ties → more facts, then list order. `usedAt` keys are lowercased area names.
  - `pickLocalService(services: string[], area: string, facts: AreaFacts, usedPairs: Map<string, Date>): { service: string; reused: boolean }` — `usedPairs` key = `${service.toLowerCase()}|${areaName(area).toLowerCase()}`; unused first (ties: most mentions of the service in the facts' texts, then list order); all used → oldest pair, `reused: true`.
  - `type LocalFact = { type: "review" | "photo" | "gsc" | "research"; ref?: string; text: string; sourceUrl?: string }`
  - `validateLocalFacts(raw: unknown, ctx: { facts: AreaFacts; requireDataFact: boolean }): { facts: LocalFact[]; problems: string[] }` — ≥ 2 facts; when `requireDataFact`, ≥ 1 review/photo/gsc whose `ref` is a review id / photo driveFileId / gsc query in `ctx.facts`; every `ref` given for those types must exist there; `research` needs an `https://` `sourceUrl`; `text` 10-300 chars.
  - `localFactsNote(area: string, service: string, facts: LocalFact[]): string` — markdown block appended to `reviewNotes`.
  - `normKeyword(k: string): string` — lowercase, collapse whitespace, trim.

- [ ] **Step 1: Failing tests** (assertions, values exact):

```ts
expect(nextPostKind(null)).toBe("AUTHORITY");
expect(nextPostKind({ kind: "AUTHORITY" })).toBe("LOCAL");
expect(nextPostKind({ kind: "LOCAL" })).toBe("AUTHORITY");
expect(areaName("Tampa, FL")).toBe("Tampa");
expect(mentionsArea("Great job on our Hyde Park bungalow", "Hyde Park")).toBe(true);
expect(mentionsArea("Fixed our dryer vent", "Rye")).toBe(false);
expect(mentionsArea("Bathroom remodel", "Bath")).toBe(false);
expect(mentionsArea("believe_drain-cleaning_sandpoint-id_03.jpg", "Sandpoint, ID")).toBe(true);
expect(mentionsArea("jobs/Hyde-Park/IMG_1.jpg", "Hyde Park")).toBe(true);
// pickLocalArea: never-used beats used; area with 0 facts is never picked; all-zero → null
// pickLocalService: unused first; all used → oldest pair with reused true
// validateLocalFacts: 1 fact → problem "at least 2 local facts"; ref not in context → problem naming the ref;
//   research without https sourceUrl → problem; requireDataFact false + 2 research facts → no problems
expect(normKeyword("  Drain  Cleaning Hyde Park ")).toBe("drain cleaning hyde park");
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `src/lib/blog/local.ts` (no Prisma imports; pure). Escape the area for the regex; boundaries are `(^|[^a-z0-9])` / `([^a-z0-9]|$)` on the lowercased text so `_` and `-` count as separators.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(blog): local post planning helpers`

---

### Task 4: LOCAL runs in the context

**Files:**
- Create: `src/lib/blog/local-context.ts`
- Modify: `src/lib/blog/context.ts` (`BlogContext`, `buildBlogContext`)
- Modify: `src/lib/blog/topics.ts` (add `fetchAreaQueries`)
- Test: `src/lib/blog/__tests__/context.test.ts` (extend)

**Interfaces:**
- Consumes: Task 3 helpers; `blogPhotos`, `fetchStrikingQueries` pattern.
- Produces:
  - `fetchAreaQueries(magnetClientId: number, areaNames: string[]): Promise<{ query: string; impressions: number; position: number }[]>` — 90 days, `query ILIKE ANY` of `%name%`, ≥ 5 impressions, top 50 by impressions (Task 3's `mentionsArea` does the whole-word filter afterwards).
  - `type LocalPlan = { area: string; service: string; reusedPair: boolean; facts: AreaFacts; requireDataFact: boolean; recentLocalPosts: { area: string; service: string | null; title: string; url: string | null }[] }`
  - `planLocalPost(args: { clientAccountId: string; magnetClientId: number | null; services: string[]; areas: string[]; photos: BlogContext["photos"]; forcedArea: string | null }): Promise<LocalPlan | null>` — loads all 5-star reviews with text (no 30 cap, same text cleanup as `blogReviews`), GSC area queries, non-rejected LOCAL posts (for `usedAt` / `usedPairs` / `recentLocalPosts`, last 10). `forcedArea` set → use it even with 0 facts and `requireDataFact = false`; else `pickLocalArea`, null when none qualifies.
  - `BlogContext` gains `postKind: PostKind | null` and `local: LocalPlan | null`, plus `localSkippedNote: string | null`.
- Rules in `buildBlogContext` (WRITE path only, after mode is decided):
  - Manual run with `config.manualMode === "LOCAL"` → `postKind = "LOCAL"`, `forcedArea = config.manualSeedTopic || null` (null → normal pick). Mode is `"WRITE"` even with nothing queued.
  - Scheduled run: `nextPostKind(latest non-rejected, non-manual post)`. If `"LOCAL"`, call `planLocalPost`; when it returns null set `postKind = "AUTHORITY"` and `localSkippedNote = "Local post skipped: no reviews, photos or search data mention any local area"`, then continue the existing queue/research logic.
  - A LOCAL scheduled run is decided **before** the queue/research branch, so it writes even when nothing is queued and ignores `approveTopicsFirst`.
  - `areas` source for LOCAL: `config.localAreas` if non-empty, else `base.areas`.
  - `postKind` is `"AUTHORITY"` for every other WRITE run and `null` in RESEARCH.

- [ ] **Step 1: Failing tests** (extend the existing mocks):
  - last scheduled post AUTHORITY + an area with a matching review → `ctx.mode === "WRITE"`, `ctx.postKind === "LOCAL"`, `ctx.local.area === "Hyde Park"`, `ctx.topic === null`.
  - same but no facts anywhere → `ctx.postKind === "AUTHORITY"`, `ctx.localSkippedNote` set.
  - manual `manualMode: "LOCAL"`, `manualSeedTopic: "Ybor City"` with no facts → `ctx.local.area === "Ybor City"`, `ctx.local.requireDataFact === false`.
  - `approveTopicsFirst: true`, nothing queued, LOCAL turn → still WRITE/LOCAL (not RESEARCH).
  - `localAreas: ["Hyde Park"]` overrides `serviceArea`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run all blog tests, expect PASS** — `npx jest src/lib/blog`.
- [ ] **Step 5: Commit** — `feat(blog): plan local posts in blog_run_context`

---

### Task 5: Submitting LOCAL posts + the two-image rule

**Files:**
- Modify: `src/lib/blog/submit.ts` (`BlogSubmitInput`, `submitBlogPost`)
- Modify: `src/lib/blog/mcp-tools.ts` (`blog_submit` schema + `blog_run_context` description)
- Test: `src/lib/blog/__tests__/submit.test.ts` (extend)

**Interfaces:**
- Consumes: `validateLocalFacts`, `localFactsNote`, `normKeyword` (Task 3); `ctx.postKind`, `ctx.local`, `ctx.localSkippedNote` (Task 4).
- Produces: `BlogSubmitInput.localFacts?: unknown`.
- Behavior:
  - LOCAL: allowed with `ctx.topic === null`; `topicId` must be absent. Problems (joined with the existing list, before the claim): `validateLocalFacts(input.localFacts, { facts: ctx.local.facts, requireDataFact: ctx.local.requireDataFact })`; `v.title` must `mentionsArea(area)`; at least one `section` heading in `doc.blocks` must `mentionsArea(area)`; `normKeyword(v.keyword)` must not equal any non-rejected post's `normKeyword(keyword)` for the client unless `ctx.local.reusedPair`.
  - Row: `kind: "LOCAL"`, `localArea: area`, `topicId: null`, `topicSource: "AGENT"`, `topic: "<service> in <area>"`, `reviewNotes = [v.notes, localFactsNote(...)]` joined. No `blogTopic.updateMany`.
  - LOCAL never auto-publishes: `auto = ctx.autoPublish && !manual && ctx.postKind !== "LOCAL"`. Headline says "awaiting approval".
  - AUTHORITY with `ctx.localSkippedNote`: append it to `reviewNotes`.
  - Two-image rule (both kinds): problem `"Add a featured image (image) and at least one photo or graphic in the body (media)"` when `input.image` is null or `mediaCheck.items` has no `photo`/`graphic`.
  - MCP `blog_submit`: `localFacts: z.array(z.object({ type: z.enum(["review","photo","gsc","research"]), ref: z.string().optional(), text: z.string(), sourceUrl: z.string().optional() })).optional()` with a describe naming the rules.

- [ ] **Step 1: Failing tests:**
  - LOCAL with 2 valid facts (1 review ref from context) → row created with `kind: "LOCAL"`, `localArea`, `topicId: null`; `publishBlogPostEverywhere` not called even with `autoPublish: true`.
  - LOCAL without `localFacts` → throws `BlogSubmitError` containing "at least 2 local facts"; `blogAutomationConfig.updateMany` (claim) not called.
  - LOCAL with fact `ref: "nope"` → error names `nope`.
  - LOCAL title without the area → error "the area name must be in the title".
  - LOCAL keyword equal to a published post's keyword → error; same with `reusedPair: true` → OK.
  - AUTHORITY with `image: null` → error contains "featured image"; with image but `media: []` → same error.
  - AUTHORITY with `ctx.localSkippedNote` → `reviewNotes` contains it.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** (`npx jest src/lib/blog`) and update any existing submit fixtures that sent no body media (add one graphic).
- [ ] **Step 5: Commit** — `feat(blog): submit local posts, require two images`

---

### Task 6: Map + "Find us on Google" footer

**Files:**
- Modify: `src/lib/gbp/types.ts`, `src/lib/gbp/parse.ts`, `src/lib/gbp/api.ts:46` (readMask)
- Create: `src/lib/blog/template/map.ts`
- Modify: `src/lib/blog/template/render.ts` (`RenderOptions`, insert before the CTA panel ~line 266)
- Modify: `src/lib/blog/template/post.ts` (`renderDesignedPost`)
- Modify: `src/lib/blog/publish.ts` (warning after WordPress create)
- Test: `src/lib/blog/__tests__/map.test.ts`, extend `render`/`publish` tests

**Interfaces:**
- Produces:
  - `GbpLocation` gains `placeId: string | null; mapsUri: string | null` (from `metadata.placeId` / `metadata.mapsUri`; readMask becomes `name,title,storefrontAddress,metadata`). No new columns: `listLocations` is already cached and client linkage uses `ClientAccount.gbpLocationIds` (spec updated to match).
  - `type LocalMap = { embedUrl: string | null; mapsUri: string }`
  - `localMapFor(clientAccountId: string, area: string | null): Promise<LocalMap | null>` — `getClientGbpLocations`; prefer the location whose `address` `mentionsArea(area)`, else the first with a `mapsUri`; `embedUrl = key && placeId ? \`https://www.google.com/maps/embed/v1/place?key=${key}&q=place_id:${placeId}\` : null` with `key = process.env.GOOGLE_MAPS_EMBED_API_KEY`; GBP not configured / throws → null.
  - `localFooterHtml(map: LocalMap, palette: Palette, businessName: string): string` — 16:9 lazy iframe (`loading="lazy"`, `referrerpolicy="no-referrer-when-downgrade"`, `title="Map of <business>"`) when `embedUrl`, plus a "Find us on Google" link (`target="_blank" rel="noopener"`) in `palette.accentText`; inline styles like the rest of the template; no dashes.
  - `RenderOptions.beforeCta?: string | null` — inserted immediately before the closing CTA panel.
  - `renderDesignedPost` post arg gains `kind?: "AUTHORITY" | "LOCAL"; localArea?: string | null`; for LOCAL it calls `localMapFor` and passes `beforeCta`; when it returns null, add `"No Google Business Profile linked: no map"` to the returned `warning`.
- Publish: after the WordPress create for a LOCAL post whose rendered body contained the iframe, if the returned content lacks `maps/embed`, set `BlogPost.warning` to include `"WordPress removed the map (the WordPress user can't post iframes)"`. Never fail.
- Env: add `GOOGLE_MAPS_EMBED_API_KEY` to `.env.example` if present and to the CLAUDE.md env list (Task 8).

- [ ] **Step 1: Failing tests:**
  - `parseLocation({ name, title, metadata: { placeId: "ChIJ1", mapsUri: "https://maps.google.com/?cid=1" } })` → `placeId: "ChIJ1"`, `mapsUri` set; missing metadata → both null.
  - `localMapFor` with key + placeId → `embedUrl` contains `q=place_id:ChIJ1`; no key → `embedUrl: null`, `mapsUri` kept; no locations → null; two locations, second address mentions the area → second chosen.
  - `renderTemplate(doc, settings, { beforeCta: "<div id=x></div>" })` → output has `id=x` before the CTA headline text.
  - `renderDesignedPost` LOCAL with no GBP → `warning` contains "no map"; AUTHORITY → `localMapFor` not called.
  - publish: LOCAL post, WordPress returns content without `maps/embed` → warning set, status unchanged.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Pass `kind`/`localArea` from every `renderDesignedPost` caller that loads a `BlogPost` (publish, preview/`DesignedPreview` loader, client draft view, HTML download): add the two fields to their selects.
- [ ] **Step 4: Run, expect PASS** (`npx jest src/lib/blog src/lib/gbp`).
- [ ] **Step 5: Commit** — `feat(blog): map and Google link on local posts`

---

### Task 7: Writer prompt + schedule

**Files:**
- Modify: `scripts/seed-blog-social-skill.ts`

- [ ] **Step 1: Prompt.** In STEP 1 add: `postKind "LOCAL" → do LOCAL below (mode is WRITE, topic is null).` Add a `LOCAL` section after WRITE, reusing W4-W9 with these differences, written as numbered lines `L1`-`L6`:
  - L1: write for `local.service` in `local.area`; keyword `"<service> <area>"` or a `local.facts.gscQueries` query that fits better; area name in the title and at least one section heading (an exception to "city names never in headings").
  - L2: build the post on `local.facts`: what reviewers in that area said (quote via `review` blocks only when on-topic), the jobs in the area's photos, the search queries people there use, plus researched local conditions (housing age, climate, soil, water, local permit practice) each with a source you opened. Never invent landmarks, jobs, customers or numbers.
  - L3: `local.recentLocalPosts` shows earlier local posts: never reuse their structure or angle with the name swapped; when `local.reusedPair` is true take a clearly different angle and say which in notes.
  - L4: images: same as W5, prefer `local.facts.photos`.
  - L5: send `localFacts` (2+, at least one review/photo/gsc with its `ref` unless `local.requireDataFact` is false; research facts with `sourceUrl`). No `topicId`.
  - L6: call `blog_submit` as in W8 and return its headline.
  - In W5 replace the "House rule: 1 featured image + 2 in-body images" line's meaning check: keep it, and add "At least one in-body photo or graphic is required (MagnetOS refuses a post without one)."
- [ ] **Step 2: Schedule.** Change `cronExpr` to `'0 18 * * 1,4' // Mondays + Thursdays 18:00 PHT`. In the `existing` branch: if `existing.cronExpr === '0 18 * * 1'`, update it to the new expr and `nextRunAt: computeNextRun(newExpr)`, log it; otherwise leave it (an admin changed it).
- [ ] **Step 3:** `npx tsc --noEmit`. Run the seed against the DB: `npx tsx scripts/seed-blog-social-skill.ts`; expected log includes "Seeded blog_syndication skill + automation" and the cron update line.
- [ ] **Step 4: Commit** — `feat(blog): writer prompt for local posts, Mon + Thu schedule`

---

### Task 8: UI, actions, docs

**Files:**
- Modify: `src/components/automations/BlogSettingsSheet.tsx` (cadence option, local areas list, approval notes)
- Modify: `src/actions/blog.ts` (`createBlogPostNow`, settings save action passes `localAreas`)
- Modify: `src/components/tools/content/CreatePostDialog.tsx` (kind + area)
- Modify: `src/lib/blog/tracker.ts` (`TrackerPost`/`TrackerRow` gain `kind`, `localArea`) and the Tools → Content results table + tracker table components that render them
- Modify: `CLAUDE.md` (Blog & Social section + env list)
- Test: `src/lib/blog/__tests__/tracker.test.ts` (extend)

**Interfaces:**
- Consumes: `buildBlogConfigPatch` `localAreas` (Task 1); `manualMode: "LOCAL"` (Task 4).
- Produces: `createBlogPostNow(clientAccountId: string, opts?: { topic?: string; keyword?: string; kind?: "AUTHORITY" | "LOCAL"; area?: string })`. LOCAL: skips the `approveTopicsFirst` block and topic creation; sets `manualMode: "LOCAL"`, `manualSeedTopic: area || null`. Success check unchanged. Existing callers keep working (`opts.topic`).

- [ ] **Step 1: Failing test:** `buildTrackerRows` maps a post with `kind: "LOCAL", localArea: "Hyde Park"` to a row with the same fields; AUTHORITY rows have `kind: "AUTHORITY"`, `localArea: null`.
- [ ] **Step 2: Run, expect FAIL; implement tracker fields; run, expect PASS.**
- [ ] **Step 3: Settings sheet.** Add `{ value: 'TWICE_WEEKLY', label: 'Twice weekly (Mon + Thu)' }`. Add a "Local post areas" list editor (one area per line in a textarea is fine; saved through the existing save action into `localAreas`), placeholder showing the client's service areas, helper text: "Local posts take turns with keyword posts. Each covers one of these areas and needs real local facts. Local posts always wait for approval." Next to the auto-publish toggle: "Local posts are never auto-published."
- [ ] **Step 4: Create post dialog.** A two-option toggle (Keyword post / Local post, default Keyword). Local hides the topic/keyword inputs and shows an optional area select (the client's `localAreas`, else service areas) with "Pick for me" as the empty option. Calls `createBlogPostNow(client, { kind: "LOCAL", area })`.
- [ ] **Step 5: Tables.** Kind badge in the results table and tracker: "Local · <area>" (`bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25`) or nothing for Authority, per `docs/ui-patterns.md` chip pattern.
- [ ] **Step 6: Docs.** CLAUDE.md Blog & Social: twice weekly (Mon + Thu cron), post kinds + alternation, local areas, facts rule, never auto-publish LOCAL, map footer + `GOOGLE_MAPS_EMBED_API_KEY`, two-image rule, migration `20261029000000_blog_local_posts`. Env list: `GOOGLE_MAPS_EMBED_API_KEY="..." # Maps Embed API (free); restrict to that API. Unset → local posts get the Google link only.`- [ ] **Step 7: Verify.** `npx tsc --noEmit`, `npm run lint`, `npx jest src/lib/blog src/lib/gbp`. Ask the user to run `npm run dev` (project memory: don't auto-start the preview), then check Blog settings sheet, Create post dialog, Tools → Content tables in light + dark.
- [ ] **Step 8: Commit** — `feat(blog): local post settings, create dialog, kind badges, docs`
