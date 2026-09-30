# GBP Local Posts & Photos Automation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add scheduled, AI-drafted GBP Standard posts (with CTA + a Drive-sourced photo) plus standalone photo uploads to the existing GBP automation tool — gated-approval by default, per-client opt-in fully-auto.

**Architecture:** Mirrors the shipped GBP review-reply feature (`GbpAutomationConfig` + per-client scheduler ticks + multi-channel notify). Adds a `GbpPost` record, a post block on `GbpAutomationConfig`, four pluggable content providers, a Drive image picker, two v4 write functions, an independent `tickGbpPosts` tick, server actions, and a Posts view in `GbpManagerView`.

**Tech Stack:** Next.js 16 / React 19 / TS strict, Prisma 7 (shared VPS Postgres), Anthropic Haiku (`claude-haiku-4-5-20251001`), Google Business Profile API v4 (`https://mybusiness.googleapis.com/v4`), Google Drive API, Jest, Tailwind v4.

## Global Constraints

- **Migrations additive only.** Shared VPS DB powers dev + prod. Use `prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script` → write `migration.sql` → `prisma migrate deploy` → `prisma generate`. **Never** `migrate reset`.
- **Automations independent.** The post feature adds its own config columns + its own tick. It must not read or modify the review fields (`enabled`, `monitorEnabled`, `replyMode`, review ticks). Gate everything on the new `postsEnabled` / `postAutoPublish`.
- **Active clients only** — mirror the review ticks' gating (config-flag driven; a cancelled client is never `postsEnabled`).
- **Writes gated** on `isGbpConfigured()`.
- **Post copy voice:** reuse `stripDashes` from `reply-drafter.ts`; no em/en dashes, human voice, no emojis/hashtags.
- **Haiku failure → hold in `QUEUED` with `error`.** Never publish empty/garbage.
- **Fully-auto + no image → fall back to `QUEUED`.** Never post text-only.
- **Branch:** `feat/gbp-local-posts` off `staging`. **Never commit unless the user asks.** Commit trailer: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **Verify:** `npx tsc --noEmit`, `npm run lint`, `npx jest` after each task; UI tasks additionally verified in browser (light + dark).

---

### Task 1: v4 write functions (`createLocalPost`, `uploadMedia`)

**Files:**
- Modify: `src/lib/gbp/api.ts`
- Test: `src/lib/gbp/__tests__/api.test.ts`

**Interfaces:**
- Consumes: existing `authed()`, `V4` const in `api.ts`.
- Produces: `createLocalPost(locationName: string, opts: { summary: string; cta?: { actionType: string; url: string } | null; mediaSourceUrl?: string | null }): Promise<string>` (returns created `name`); `uploadMedia(locationName: string, sourceUrl: string): Promise<string>`.

- [ ] **Step 1: Write failing tests** (append to `api.test.ts`)

```ts
it("creates a STANDARD local post with cta + media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ name: "accounts/1/locations/2/localPosts/9" }) });
  const { createLocalPost } = await import("@/lib/gbp/api");
  const name = await createLocalPost("accounts/1/locations/2", {
    summary: "New gutter guards installed this week.",
    cta: { actionType: "LEARN_MORE", url: "https://x.com" },
    mediaSourceUrl: "https://drive/img.jpg",
  });
  expect(name).toBe("accounts/1/locations/2/localPosts/9");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/localPosts");
  expect(init.method).toBe("POST");
  const b = JSON.parse(init.body);
  expect(b.topicType).toBe("STANDARD");
  expect(b.summary).toContain("gutter guards");
  expect(b.callToAction).toEqual({ actionType: "LEARN_MORE", url: "https://x.com" });
  expect(b.media).toEqual([{ mediaFormat: "PHOTO", sourceUrl: "https://drive/img.jpg" }]);
});

it("creates a text-only post when no cta/media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ name: "n" }) });
  const { createLocalPost } = await import("@/lib/gbp/api");
  await createLocalPost("accounts/1/locations/2", { summary: "hi" });
  const b = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(b.callToAction).toBeUndefined();
  expect(b.media).toBeUndefined();
});

it("uploads media via POST /media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ name: "m1" }) });
  const { uploadMedia } = await import("@/lib/gbp/api");
  await uploadMedia("accounts/1/locations/2", "https://drive/img.jpg");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/media");
  expect(init.method).toBe("POST");
  const b = JSON.parse(init.body);
  expect(b.mediaFormat).toBe("PHOTO");
  expect(b.sourceUrl).toBe("https://drive/img.jpg");
});
```

- [ ] **Step 2: Run tests, verify they fail** — `npx jest src/lib/gbp/__tests__/api.test.ts` → FAIL (functions undefined).

- [ ] **Step 3: Implement** (append to `api.ts`)

```ts
/** Create a STANDARD "What's new" local post. Returns the created resource name. */
export async function createLocalPost(
  locationName: string,
  opts: { summary: string; cta?: { actionType: string; url: string } | null; mediaSourceUrl?: string | null }
): Promise<string> {
  const body: Record<string, unknown> = { languageCode: "en", summary: opts.summary, topicType: "STANDARD" };
  if (opts.cta) body.callToAction = { actionType: opts.cta.actionType, url: opts.cta.url };
  if (opts.mediaSourceUrl) body.media = [{ mediaFormat: "PHOTO", sourceUrl: opts.mediaSourceUrl }];
  const res = await authed(`${V4}/${locationName}/localPosts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return ((await res.json()) as { name?: string }).name ?? "";
}

/** Upload a photo to a location's gallery (sourceUrl fetched by Google). */
export async function uploadMedia(locationName: string, sourceUrl: string): Promise<string> {
  const res = await authed(`${V4}/${locationName}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mediaFormat: "PHOTO", sourceUrl, locationAssociation: { category: "ADDITIONAL" } }),
  });
  return ((await res.json()) as { name?: string }).name ?? "";
}
```

- [ ] **Step 4: Run tests, verify pass** — `npx jest src/lib/gbp/__tests__/api.test.ts` → PASS.
- [ ] **Step 5: `npx tsc --noEmit`** → clean.
- [ ] **Step 6: Commit** (only if the user has asked to commit)

```bash
git add src/lib/gbp/api.ts src/lib/gbp/__tests__/api.test.ts
git commit -m "feat(gbp): v4 createLocalPost + uploadMedia write functions"
```

---

### Task 2: Live write verification (MANUAL — requires user approval)

**This task writes to a real client's public Google listing.** Do NOT run it without the user's explicit go-ahead and a location they name. It is a one-off proof, not committed code.

- [ ] **Step 1:** Ask the user for a safe location (ideally Magnet's own listing or a throwaway) and confirm they approve one real test post + photo.
- [ ] **Step 2:** Write a throwaway script in the scratchpad that: resolves the location resource name, calls `uploadMedia` with a public test image URL, calls `createLocalPost` with a test summary + `LEARN_MORE` CTA + that image, prints the created `name`.
- [ ] **Step 3:** Run it. Confirm the post + photo appear on the listing (Google dashboard / maps).
- [ ] **Step 4:** Delete the test post via `DELETE {V4}/{postName}` and remove the test photo. Delete the script.
- [ ] **Step 5:** Record the outcome. If writes fail, STOP and report — the feature is not shippable until this passes.

---

### Task 3: Schema + migration (`GbpPost` + config columns)

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<ts>_gbp_local_posts/migration.sql`

**Interfaces:**
- Produces: Prisma model `GbpPost`, enum `GbpPostState`, new `GbpAutomationConfig` columns (see spec §Data model).

- [ ] **Step 1:** Add to `schema.prisma`:

```prisma
enum GbpPostState {
  QUEUED
  PUBLISHED
  FAILED
  DISCARDED
}

model GbpPost {
  id               String        @id @default(cuid())
  clientAccountId  String
  clientAccount    ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  locationName     String
  status           GbpPostState  @default(QUEUED)
  body             String        @db.Text
  angle            String?
  contentStrategy  String
  ctaType          String?
  ctaUrl           String?
  imageDriveFileId String?
  imageUrl         String?
  imageSource      String?
  googlePostName   String?
  publishedAt      DateTime?
  publishedByUserId String?
  autoPublished    Boolean       @default(false)
  error            String?
  createdAt        DateTime      @default(now())
  updatedAt        DateTime      @updatedAt

  @@index([clientAccountId, status])
  @@index([clientAccountId, createdAt])
}
```

Add the `GbpPost[]` back-relation to `ClientAccount` (find the model, add `gbpPosts GbpPost[]`). Add the post columns to `GbpAutomationConfig`:

```prisma
  postsEnabled         Boolean  @default(false)
  postAutoPublish      Boolean  @default(false)
  postContentStrategy  String   @default("PROFILE_ANGLES")
  postCadence          String   @default("WEEKLY")
  nextPostAt           DateTime?
  postDriveFolderId    String?
  postCtaType          String   @default("LEARN_MORE")
  postCtaUrl           String?
  postInstructions     String?  @db.Text
  postTopics           Json?
  postUsedImageFileIds Json?
```

- [ ] **Step 2: Generate the migration SQL** (do NOT use `migrate dev`):

```bash
npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/_tmp.sql
```

Review `_tmp.sql`, confirm it is only `CREATE TYPE` / `CREATE TABLE` / `ALTER TABLE ... ADD COLUMN` (all additive), then move it into `prisma/migrations/<timestamp>_gbp_local_posts/migration.sql`.

- [ ] **Step 3: Apply + regenerate:**

```bash
npx prisma migrate deploy
npx prisma generate
```

- [ ] **Step 4: Verify** — `npx tsc --noEmit` sees `GbpPost` / new config fields on the Prisma client.
- [ ] **Step 5: Commit** (if asked) — `git add prisma/schema.prisma prisma/migrations` ; `git commit -m "feat(gbp): GbpPost model + post-automation config columns"`.

---

### Task 4: Post drafter helper + provider interface + `profile-angles` provider

**Files:**
- Create: `src/lib/gbp/content/types.ts` (interfaces), `src/lib/gbp/content/drafter.ts`, `src/lib/gbp/content/profile-angles.ts`
- Test: `src/lib/gbp/content/__tests__/profile-angles.test.ts`

**Interfaces:**
- Consumes: `stripDashes` from `../reply-drafter`, `GbpAutomationConfig` type.
- Produces:
  - `types.ts`: `PostContext { config; businessInfo: string | null; services: string[] | null }`, `DraftedPost { body: string; angle: string; suggestedCta: { type: string; url: string | null } | null }`, `PostContentProvider { key: string; generate(ctx: PostContext): Promise<DraftedPost> }`.
  - `drafter.ts`: `draftPostBody(prompt: string): Promise<string>` (Haiku call; **throws** on error/missing key), plus exported `ANGLES: string[]`.

- [ ] **Step 1: Write failing test** (`profile-angles.test.ts`) — mock the drafter:

```ts
jest.mock("@/lib/gbp/content/drafter", () => ({
  draftPostBody: jest.fn().mockResolvedValue("Fresh gutter guards keep leaves out all season."),
  ANGLES: ["service spotlight", "seasonal tip"],
}));
import { profileAnglesProvider } from "@/lib/gbp/content/profile-angles";

it("drafts from business info and picks a rotating angle", async () => {
  const ctx = {
    config: { postUsedImageFileIds: null } as any,
    businessInfo: "Gutter cleaning company in TX",
    services: ["gutter cleaning", "guards"],
  };
  const out = await profileAnglesProvider.generate(ctx as any);
  expect(out.body).toContain("gutter");
  expect(out.angle).toBeTruthy();
  expect(profileAnglesProvider.key).toBe("PROFILE_ANGLES");
});
```

- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** `types.ts`, then `drafter.ts` (mirror `reply-drafter.ts`: `new Anthropic({ apiKey })`, model `claude-haiku-4-5-20251001`, `max_tokens: 400`, return `stripDashes(text)`; **throw** `new Error("no ANTHROPIC_API_KEY")` when unset and rethrow on model error), then `profile-angles.ts` (build a prompt from `businessInfo` + a pseudo-random angle from `ANGLES`, call `draftPostBody`, return `{ body, angle, suggestedCta: null }`).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: `tsc` clean.**
- [ ] **Step 6: Commit** (if asked): `feat(gbp): post drafter + profile-angles content provider`.

---

### Task 5: `topic-calendar` provider

**Files:** Create `src/lib/gbp/content/topic-calendar.ts`; Test `src/lib/gbp/content/__tests__/topic-calendar.test.ts`

**Interfaces:** Consumes `PostContext`, `draftPostBody`. Produces `topicCalendarProvider: PostContentProvider` (key `TOPIC_CALENDAR`). Reads `config.postTopics` as `{ topics: string[]; cursor: number }`.

- [ ] **Step 1: Write failing tests:** (a) pops `topics[cursor]`, uses it as the angle, calls drafter; (b) empty/missing topics list → `generate` **throws** (holds in queue). Mock `draftPostBody`.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** — parse `postTopics` defensively; if no topics → `throw new Error("topic calendar empty")`; else pick `topics[cursor % topics.length]`, prompt drafter, return `{ body, angle: topic, suggestedCta: null }`. (Cursor advance happens in the tick when it persists config — provider stays pure.)
- [ ] **Step 4: Run → PASS.** **Step 5: tsc.** **Step 6: Commit if asked.**

---

### Task 6: `signal-driven` provider

**Files:** Create `src/lib/gbp/content/signal-driven.ts`; Test `.../__tests__/signal-driven.test.ts`

**Interfaces:** Consumes `PostContext`, `draftPostBody`, `prisma` (recent `GbpReviewRecord`). Produces `signalDrivenProvider` (key `SIGNAL_DRIVEN`). Also export `pickSeasonalNote(date: Date): string` (pure, testable) mapping month → a seasonal hook.

- [ ] **Step 1: Write failing tests:** (a) `pickSeasonalNote` returns a non-empty hook for a given month; (b) `generate` prefers a recent 4–5★ review when present (mock prisma `gbpReviewRecord.findFirst`), falls back to seasonal+services when none. Mock `draftPostBody` + prisma.
- [ ] **Step 2: FAIL → Step 3: Implement** (`findFirst` recent high-star review for the client; build prompt with the strongest available signal; angle = `"review highlight"` | `"seasonal"` | `"service"`).
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 7: `kb-grounded` provider + resolver `index.ts`

**Files:** Create `src/lib/gbp/content/kb-grounded.ts`, `src/lib/gbp/content/index.ts`; Test `.../__tests__/resolver.test.ts`

**Interfaces:** `kbGroundedProvider` (key `KB_GROUNDED`) — reuse the agents RAG retrieval + `getVoiceExamples` for the client (import the existing helpers; keep the call thin and mock-friendly). `index.ts`: `getPostProvider(strategy: string): PostContentProvider` returning the matching provider, defaulting to `profileAnglesProvider`.

- [ ] **Step 1: Write failing test** for `getPostProvider` — each of the 4 keys resolves to a provider whose `.key` matches; unknown key → profile-angles.
- [ ] **Step 2: FAIL → Step 3: Implement** kb-grounded (retrieve top chunks, pass as context to `draftPostBody`; on retrieval failure fall back to profile-style prompt) + the resolver map.
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 8: Image picker (`media.ts` → `pickPostImage`)

**Files:** Create `src/lib/gbp/media.ts`; Test `src/lib/gbp/__tests__/media.test.ts`

**Interfaces:**
- Consumes: `getDriveClient` (from `@/lib/google-drive`), `prisma`.
- Produces: `pickPostImage(config: GbpAutomationConfig): Promise<{ driveFileId: string; publicUrl: string } | null>` — lists images in `config.postDriveFolderId`, excludes `config.postUsedImageFileIds`, picks oldest unused, sets anyone-viewable, returns `{ driveFileId, publicUrl: 'https://drive.google.com/uc?export=view&id=<id>' }`. No folder / no unused files / no Drive → `null`.

- [ ] **Step 1: Write failing tests** (mock `getDriveClient` returning a fake `drive` with `files.list` + `permissions.create`): (a) picks the first file not in `postUsedImageFileIds`; (b) all used → `null`; (c) no `postDriveFolderId` → `null` (no Drive call).
- [ ] **Step 2: FAIL → Step 3: Implement** — query `'<folderId>' in parents and mimeType contains 'image/' and trashed = false`, `orderBy: createdTime`, filter used IDs, `permissions.create({ type: 'anyone', role: 'reader' })` (swallow error), build direct URL.
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 9: Post notify helper

**Files:** Modify `src/lib/gbp/notify.ts` (add `notifyGbpPost`); Test `src/lib/gbp/__tests__/notify-post.test.ts`

**Interfaces:** `notifyGbpPost(params: { config: GbpAutomationConfig; post: GbpPost; kind: "awaitingApproval" | "published" | "failed" }): Promise<void>` — best-effort, never throws; reuses in-app / Discord (`"gbp-reviews"` channel) / WhatsApp gated by the existing `config.notifyInApp/notifyDiscord` + the WA blob. In-app `linkUrl: "/tools/gbp"`.

- [ ] **Step 1: Write failing test** — in-app notification created for owner+members when `notifyInApp` (mock prisma + discord + wa send). Verify never throws when a channel errors.
- [ ] **Step 2: FAIL → Step 3: Implement** (copy the structure of `notifyGbpReview`; subject/body per kind).
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 10: `tickGbpPosts` scheduler tick + cadence

**Files:** Create `src/lib/gbp/post-scheduler.ts`; Test `src/lib/gbp/__tests__/post-scheduler.test.ts`

**Interfaces:**
- Consumes: `getPostProvider`, `pickPostImage`, `createLocalPost`, `notifyGbpPost`, `getClientGbpLocationNames`, `prisma`.
- Produces: `advanceCadence(from: Date, cadence: string): Date` (pure), `tickGbpPosts(): Promise<{ ran: number; queued: number; published: number; failed: number }>`.

- [ ] **Step 1: Write failing tests** (mock providers/media/api/notify/prisma):
  - `advanceCadence`: `WEEKLY` → +7d, `TWICE_WEEKLY` → +3.5d (or +3d), `BIWEEKLY` → +14d, `MONTHLY` → +30d.
  - gated (postAutoPublish=false): creates a `GbpPost` `QUEUED`, does NOT call `createLocalPost`, calls `notifyGbpPost` awaitingApproval, advances `nextPostAt`.
  - auto + image: calls `createLocalPost`, post `PUBLISHED`, `autoPublished=true`.
  - auto + NO image: leaves `QUEUED` (fallback), does NOT call `createLocalPost`.
  - provider throws: creates `FAILED`/held row with `error`, never aborts the loop; second client still runs.

- [ ] **Step 2: FAIL → Step 3: Implement** — select `gbpAutomationConfig.findMany({ where: { postsEnabled: true } })`, filter to `nextPostAt == null || nextPostAt <= now`; per client resolve first location via `getClientGbpLocationNames` (skip if none); load `businessInfo` from `clientAccount.aiContext`; `getPostProvider(config.postContentStrategy).generate(ctx)` in try/catch; `pickPostImage`; create the `GbpPost`; branch on `postAutoPublish && image`; persist `postUsedImageFileIds` + topic cursor (if `TOPIC_CALENDAR`) + `nextPostAt = advanceCadence(now, cadence)`. Errors per-client logged, loop continues.
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 11: Register the tick in `src/lib/scheduler.ts`

**Files:** Modify `src/lib/scheduler.ts`

- [ ] **Step 1:** Import `tickGbpPosts`; register a cron (e.g. `"*/30 * * * *"` — every 30 min; the per-client `nextPostAt` gate controls actual cadence) inside the existing GBP block, wrapped in try/catch with a `console.log` summary, matching the review ticks' registration style. Wire the scheduler-heartbeat if the review ticks do.
- [ ] **Step 2: Verify** `npx tsc --noEmit` + `npm run build` (or `next build` dry) succeeds; confirm no duplicate schedule + the tick is inside the same guard as `tickGbpMonitor`.
- [ ] **Step 3: Commit if asked** — `feat(gbp): register tickGbpPosts cron`.

---

### Task 12: Config plumbing (`config.ts` + Zod in actions)

**Files:** Modify `src/lib/gbp/config.ts`; Test `src/lib/gbp/__tests__/config.test.ts` (create if absent)

**Interfaces:** Extend `GbpConfigInput` + `FIELDS` with the post fields; add `pickGbpPostConfigPatch` if a separate whitelist is cleaner. Keep the review whitelist intact.

- [ ] **Step 1: Write failing test** — `pickGbpConfigPatch` passes through the new post fields and drops unknown keys; leaves review fields intact.
- [ ] **Step 2: FAIL → Step 3: Implement** — add the post keys to `FIELDS` + the `GbpConfigInput` type.
- [ ] **Step 4: PASS. Step 5: tsc. Step 6: Commit if asked.**

---

### Task 13: Server actions (`src/actions/gbp-posts.ts`)

**Files:** Create `src/actions/gbp-posts.ts`; Test `src/actions/__tests__/gbp-posts.test.ts`

**Interfaces (all `requireAdminOrManager()`):** `listGbpPosts(clientAccountId, status?)`, `approveGbpPost(postId)` (atomic status claim → `createLocalPost` → `PUBLISHED` + `publishedByUserId`; on API error revert to `QUEUED` + `error`), `editGbpPost(postId, patch)`, `discardGbpPost(postId)`, `regenerateGbpPost(postId)`, `attachGbpPostImage(postId, { driveFileId?, publicUrl? })`, `pushPhotosToGallery(clientAccountId, driveFileIds[])`, `saveGbpPostConfig(clientAccountId, patch)`. `revalidatePath("/tools/gbp")`.

- [ ] **Step 1: Write failing tests** for the pure-logic bits: `approveGbpPost` double-call publishes once (atomic `updateMany` claim count check — mirror `tickGbpAutoPost`); `approveGbpPost` reverts on `createLocalPost` throw. Mock prisma + api + auth.
- [ ] **Step 2: FAIL → Step 3: Implement** all actions (thin CRUD + the claim-guarded approve/publish).
- [ ] **Step 4: PASS. Step 5: tsc + lint. Step 6: Commit if asked.**

---

### Task 14: Posts view in `GbpManagerView`

**Files:** Modify `src/components/tools/gbp/GbpManagerView.tsx`; create `src/components/tools/gbp/GbpPostsPanel.tsx` + `GbpPostConfigPanel.tsx` as needed.

- [ ] **Step 1:** Add a "Posts" view/section: approval queue cards (image preview, body, angle chip, CTA, Approve / Edit / Discard / Regenerate; manual-attach control when no image), published/failed history, and the config panel (postsEnabled toggle, strategy picker with the 4 options, cadence, Drive folder field, CTA type/url, `postInstructions`, `postTopics` editor shown only for `TOPIC_CALENDAR`, and the amber `postAutoPublish` toggle disabled unless `postsEnabled` — mirror the LSA auto-rate auto-submit treatment). Wire to the Task 13 actions.
- [ ] **Step 2: Verify in browser** (`npm run dev`, user-run) — the user checks the Posts view renders in **both light and dark**, approve/edit/discard work against a QUEUED row, and the auto-publish toggle gating behaves. (Do not auto-start the preview.)
- [ ] **Step 3: `tsc` + `lint` clean.**
- [ ] **Step 4: Commit if asked** — `feat(gbp): local posts approval queue + config UI`.

---

### Task 15: Full-suite verification & finish

- [ ] **Step 1:** `npx jest` (whole suite green), `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 2:** Confirm the review automation is untouched (no diff to review tick behavior; run the existing gbp scheduler/report/api tests).
- [ ] **Step 3:** Use `superpowers:finishing-a-development-branch` to present merge/PR options. **Do not push to `origin/*` without explicit user approval.**

## Self-Review notes

- **Spec coverage:** data model (T3), 4 providers (T4–7), image pipeline + gallery push (T8, T13), v4 writes + write-gate (T1–2), scheduler + control (T10–11), notify (T9), config (T12), actions (T13), UI (T14), tests (each task), migration (T3). All spec sections mapped.
- **Type consistency:** `DraftedPost`/`PostContext`/`PostContentProvider` defined in T4, consumed unchanged in T5–7, T10. `pickPostImage` return shape defined T8, consumed T10. `createLocalPost` signature defined T1, consumed T10 + T13.
- **No placeholders:** each code step carries real snippets or exact prisma/api signatures.
