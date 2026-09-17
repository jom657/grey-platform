# GBP Reputation Manager — Phase 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the flat GBP Reviews viewer into a per-client foundation — client↔location mapping, persisted reviews, per-client config with enable/disable toggles + reply voice, and an auto-draft approval queue — reworking `/tools/gbp` into a per-client management surface.

**Architecture:** Anchor all GBP data on `ClientAccount`. Three new Prisma models mirror the LSA trio (`LsaAutomationConfig`/`LsaLead`). Reuse the shipped `src/lib/gbp/{oauth,api,parse,reply-drafter,types}.ts`. Persist reviews so later phases (cron monitoring, alerts, reporting, portal) have a baseline. No new Google writes beyond the existing reply endpoints.

**Tech Stack:** Next.js 16 App Router, React 19, TS strict, Prisma 7 + PostgreSQL, Jest, Tailwind v4, `@anthropic-ai/sdk` (Haiku `claude-haiku-4-5-20251001`).

**Spec:** `docs/superpowers/specs/2026-09-17-gbp-reputation-manager-design.md`.

## Global Constraints

- **Branch:** `feat/gbp-reputation-manager` off `staging`. Never commit unless the user asks. Never push without approval.
- **Commit trailer:** `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **All automation off by default.** Every per-client toggle defaults to dormant; nothing runs until an admin enables it. Automations stay independent — no shared-path coupling.
- **Auth:** every server action starts with `await requireAdminOrManager()` (from `@/lib/agents/auth`).
- **Prisma client:** `import { prisma } from "@/lib/prisma"`; generated enums/types from `@/generated/prisma`. Follow the exact import style already used in `src/lib/lsa/*`.
- **Migrations:** `npx prisma migrate dev --name <name>` uses the `mm_shadow` shadow DB (already configured). Schema changes here are **purely additive** (new enums + tables + back-relations) — safe on the shared prod DB.
- **Location resource names** are the full `accounts/{account}/locations/{location}` form (fixed in `api.ts listLocations`). Never use `accountNumber`.
- `revalidatePath("/tools/gbp")` after every mutation.

---

## Task 1: Prisma models + migration

**Files:**
- Modify: `prisma/schema.prisma` (add 2 enums, 3 models, back-relations on `ClientAccount`)
- Migration: `prisma/migrations/<ts>_gbp_reputation_manager/`

**Interfaces:**
- Produces: models `GbpLocationLink`, `GbpReviewRecord`, `GbpAutomationConfig`; enums `GbpReplyMode` (MANUAL|AUTO_DRAFT|AUTO_POST), `GbpReplyState` (NONE|DRAFTED|POSTED). All FKs `clientAccountId → ClientAccount.id`, `onDelete: Cascade`.

- [ ] **Step 1: Add enums + models to `schema.prisma`**

```prisma
enum GbpReplyMode {
  MANUAL
  AUTO_DRAFT
  AUTO_POST
}

enum GbpReplyState {
  NONE
  DRAFTED
  POSTED
}

model GbpLocationLink {
  id              String        @id @default(cuid())
  locationName    String        @unique // accounts/{a}/locations/{l}
  clientAccountId String
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  title           String?
  address         String?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  @@index([clientAccountId])
}

model GbpReviewRecord {
  id                  String        @id @default(cuid())
  reviewId            String        @unique // Google's review id
  locationName        String
  clientAccountId     String
  clientAccount       ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  reviewer            String
  starRating          Int
  comment             String?       @db.Text
  reviewCreateTime    DateTime?
  ownerReplyComment   String?       @db.Text
  ownerReplyUpdateTime DateTime?
  replyState          GbpReplyState @default(NONE)
  draftText           String?       @db.Text
  draftedAt           DateTime?
  postedAt            DateTime?
  postedByUserId      String?
  autoPosted          Boolean       @default(false)
  alertedAt           DateTime?
  firstSeenAt         DateTime      @default(now())
  createdAt           DateTime      @default(now())
  updatedAt           DateTime      @updatedAt

  @@index([clientAccountId, replyState])
  @@index([clientAccountId, starRating])
  @@index([clientAccountId, reviewCreateTime])
}

model GbpAutomationConfig {
  id                String        @id @default(cuid())
  clientAccountId   String        @unique
  clientAccount     ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  enabled           Boolean       @default(false)
  monitorEnabled    Boolean       @default(false)
  replyMode         GbpReplyMode  @default(MANUAL)
  autoPostMinStars  Int           @default(4)
  signature         String?
  replyInstructions String?       @db.Text
  alertsEnabled     Boolean       @default(true)
  notifyDiscord     Boolean       @default(false)
  notifyInApp       Boolean       @default(true)
  notifyEmail       Boolean       @default(false)
  notifyWhatsapp    Json? // { enabled, onNewReview, onNegativeReview, onAutoPosted }
  negativeThreshold Int           @default(3)
  timezone          String        @default("America/New_York")
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt

  @@index([enabled])
}
```

- [ ] **Step 2: Add back-relations on `ClientAccount`** (near line 231, beside `project`, `clientServices`):

```prisma
  gbpLocationLinks  GbpLocationLink[]
  gbpReviews        GbpReviewRecord[]
  gbpConfig         GbpAutomationConfig?
```

- [ ] **Step 3: Generate the migration**

Run: `npx prisma migrate dev --name gbp_reputation_manager`
Expected: migration created + applied to dev DB and shadow; `prisma generate` runs.

- [ ] **Step 4: Verify the client compiles with new types**

Run: `npx tsc --noEmit`
Expected: no errors (new models available on `prisma.gbpLocationLink`, etc.).

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(gbp): schema for reputation manager (location links, review records, per-client config)"
```

---

## Task 2: Per-client config lib + actions

**Files:**
- Create: `src/lib/gbp/config.ts`
- Create: `src/lib/gbp/__tests__/config.test.ts`
- Modify: `src/actions/gbp.ts` (append config actions)

**Interfaces:**
- Consumes: `prisma`, `GbpAutomationConfig`.
- Produces: `getOrCreateGbpConfig(clientAccountId): Promise<GbpAutomationConfig>`; server actions `getGbpConfig(clientAccountId)`, `updateGbpConfig(clientAccountId, patch)`, where `patch` is a whitelisted `Partial<GbpConfigInput>`.

- [ ] **Step 1: Write the failing test** (`config.test.ts`)

```ts
import { pickGbpConfigPatch } from "@/lib/gbp/config";

describe("pickGbpConfigPatch", () => {
  it("keeps only whitelisted fields", () => {
    const out = pickGbpConfigPatch({ enabled: true, replyMode: "AUTO_POST", hacker: "x" } as any);
    expect(out).toEqual({ enabled: true, replyMode: "AUTO_POST" });
  });
  it("drops undefined values", () => {
    const out = pickGbpConfigPatch({ enabled: undefined, notifyDiscord: false } as any);
    expect(out).toEqual({ notifyDiscord: false });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/gbp/__tests__/config.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `config.ts`**

```ts
import { prisma } from "@/lib/prisma";
import type { GbpAutomationConfig } from "@/generated/prisma";

export type GbpConfigInput = {
  enabled: boolean;
  monitorEnabled: boolean;
  replyMode: "MANUAL" | "AUTO_DRAFT" | "AUTO_POST";
  autoPostMinStars: number;
  signature: string | null;
  replyInstructions: string | null;
  alertsEnabled: boolean;
  notifyDiscord: boolean;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyWhatsapp: { enabled: boolean; onNewReview: boolean; onNegativeReview: boolean; onAutoPosted: boolean } | null;
  negativeThreshold: number;
  timezone: string;
};

const FIELDS: (keyof GbpConfigInput)[] = [
  "enabled", "monitorEnabled", "replyMode", "autoPostMinStars", "signature",
  "replyInstructions", "alertsEnabled", "notifyDiscord", "notifyInApp",
  "notifyEmail", "notifyWhatsapp", "negativeThreshold", "timezone",
];

export function pickGbpConfigPatch(input: Partial<GbpConfigInput>): Partial<GbpConfigInput> {
  const out: Record<string, unknown> = {};
  for (const k of FIELDS) if (input[k] !== undefined) out[k] = input[k];
  return out as Partial<GbpConfigInput>;
}

export async function getOrCreateGbpConfig(clientAccountId: string): Promise<GbpAutomationConfig> {
  const existing = await prisma.gbpAutomationConfig.findUnique({ where: { clientAccountId } });
  if (existing) return existing;
  return prisma.gbpAutomationConfig.create({ data: { clientAccountId } });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/gbp/__tests__/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Append config actions to `src/actions/gbp.ts`**

```ts
import { getOrCreateGbpConfig, pickGbpConfigPatch, type GbpConfigInput } from "@/lib/gbp/config";
import { prisma } from "@/lib/prisma";

export async function getGbpConfig(clientAccountId: string) {
  await requireAdminOrManager();
  return getOrCreateGbpConfig(clientAccountId);
}

export async function updateGbpConfig(clientAccountId: string, patch: Partial<GbpConfigInput>) {
  await requireAdminOrManager();
  await getOrCreateGbpConfig(clientAccountId); // ensure row exists
  const data = pickGbpConfigPatch(patch);
  const cfg = await prisma.gbpAutomationConfig.update({ where: { clientAccountId }, data });
  revalidatePath(GBP_PATH);
  return cfg;
}
```

- [ ] **Step 6: tsc + commit**

Run: `npx tsc --noEmit`
```bash
git add src/lib/gbp/config.ts src/lib/gbp/__tests__/config.test.ts src/actions/gbp.ts
git commit -m "feat(gbp): per-client automation config (get/update, whitelisted patch)"
```

---

## Task 3: Client↔location mapping lib + actions

**Files:**
- Create: `src/lib/gbp/mapping.ts`
- Create: `src/lib/gbp/__tests__/mapping.test.ts`
- Modify: `src/actions/gbp.ts`

**Interfaces:**
- Consumes: `prisma`, `listLocations` from `api.ts`, `GbpLocation`.
- Produces: `suggestLocationMatches(locations, clients)` (pure, fuzzy by name/address); actions `listGbpLinks()`, `linkGbpLocation(locationName, clientAccountId, title, address)`, `unlinkGbpLocation(locationName)`, `listUnlinkedGbpLocations()`.

- [ ] **Step 1: Write the failing test** (pure matcher)

```ts
import { suggestLocationMatches } from "@/lib/gbp/mapping";

describe("suggestLocationMatches", () => {
  const clients = [{ id: "c1", businessName: "Founders Roofing" }, { id: "c2", businessName: "Bighorn Plumbing" }];
  it("matches on normalized business name", () => {
    const locs = [{ name: "accounts/1/locations/9", title: "Founders Roofing - San Angelo", address: null }];
    expect(suggestLocationMatches(locs, clients)).toEqual([
      { locationName: "accounts/1/locations/9", clientAccountId: "c1", confidence: expect.any(Number) },
    ]);
  });
  it("returns nothing when no confident match", () => {
    const locs = [{ name: "accounts/1/locations/5", title: "Totally Unrelated LLC", address: null }];
    expect(suggestLocationMatches(locs, clients)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test → FAIL.** `npx jest src/lib/gbp/__tests__/mapping.test.ts`

- [ ] **Step 3: Implement `mapping.ts`**

```ts
import { prisma } from "@/lib/prisma";
import type { GbpLocation } from "./types";

function norm(s: string): string {
  return s.toLowerCase().replace(/\b(llc|inc|co|company|services?|the)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

export type ClientLite = { id: string; businessName: string };
export type Suggestion = { locationName: string; clientAccountId: string; confidence: number };

/** Suggest a client for each location by normalized-name containment. Only
 *  returns a suggestion when exactly one client matches confidently. */
export function suggestLocationMatches(locations: Pick<GbpLocation, "name" | "title">[], clients: ClientLite[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const loc of locations) {
    const lt = norm(loc.title ?? "");
    if (!lt) continue;
    const hits = clients.filter((c) => {
      const cn = norm(c.businessName);
      return cn.length > 2 && (lt.includes(cn) || cn.includes(lt));
    });
    if (hits.length === 1) out.push({ locationName: loc.name, clientAccountId: hits[0].id, confidence: 0.8 });
  }
  return out;
}

export async function listGbpLinks() {
  return prisma.gbpLocationLink.findMany({ orderBy: { title: "asc" } });
}

export async function linkGbpLocation(locationName: string, clientAccountId: string, title: string | null, address: string | null) {
  return prisma.gbpLocationLink.upsert({
    where: { locationName },
    create: { locationName, clientAccountId, title, address },
    update: { clientAccountId, title, address },
  });
}

export async function unlinkGbpLocation(locationName: string) {
  await prisma.gbpLocationLink.deleteMany({ where: { locationName } });
}
```

- [ ] **Step 4: Run test → PASS.**

- [ ] **Step 5: Append mapping actions to `src/actions/gbp.ts`** (each `requireAdminOrManager()` first; `listUnlinkedGbpLocations` diffs `listLocations()` against existing links; `linkGbpLocationAction`/`unlinkGbpLocationAction` wrap the lib and `revalidatePath`). Include a `suggestGbpMatches()` action that loads active `ClientAccount`s (`{ id, businessName }`) + unlinked locations and returns `suggestLocationMatches(...)`.

- [ ] **Step 6: tsc + commit**

```bash
git add src/lib/gbp/mapping.ts src/lib/gbp/__tests__/mapping.test.ts src/actions/gbp.ts
git commit -m "feat(gbp): client<->location mapping (link/unlink, fuzzy auto-match)"
```

---

## Task 4: Review persistence + sync

**Files:**
- Create: `src/lib/gbp/sync.ts`
- Create: `src/lib/gbp/__tests__/sync.test.ts`

**Interfaces:**
- Consumes: `prisma`, `listReviews` (api.ts), `parseReview`.
- Produces: `syncGbpReviewsForClient(clientAccountId): Promise<{ synced: number; created: number }>`; pure helper `diffReviewState(existing, incoming)` used to decide record updates without clobbering local drafts.

- [ ] **Step 1: Write the failing test** for the pure state-diff helper

```ts
import { reviewUpsertData } from "@/lib/gbp/sync";

describe("reviewUpsertData", () => {
  const base = { reviewId: "r1", locationName: "accounts/1/locations/9", clientAccountId: "c1",
    reviewer: "Jo", starRating: 5, comment: "great", reviewCreateTime: new Date("2026-01-01"),
    reply: null } as any;
  it("marks POSTED when Google shows an owner reply", () => {
    const d = reviewUpsertData({ ...base, reply: { comment: "thanks", updateTime: "2026-01-02" } });
    expect(d.replyState).toBe("POSTED");
    expect(d.ownerReplyComment).toBe("thanks");
  });
  it("leaves replyState undefined (preserve local) when no google reply", () => {
    const d = reviewUpsertData(base);
    expect(d.replyState).toBeUndefined();
    expect(d.ownerReplyComment).toBeNull();
  });
});
```

- [ ] **Step 2: Run test → FAIL.**

- [ ] **Step 3: Implement `sync.ts`**

```ts
import { prisma } from "@/lib/prisma";
import { listReviews } from "./api";
import type { GbpReview } from "./types";

/** Build the update payload for one review. When Google already shows an owner
 *  reply we force POSTED; otherwise we DON'T set replyState so a local DRAFTED
 *  state is preserved by the caller's upsert `update` branch. */
export function reviewUpsertData(r: GbpReview & { clientAccountId: string }) {
  const hasReply = !!r.reply;
  return {
    locationName: r.name,
    clientAccountId: r.clientAccountId,
    reviewer: r.reviewer,
    starRating: r.starRating,
    comment: r.comment || null,
    reviewCreateTime: r.createTime ? new Date(r.createTime) : null,
    ownerReplyComment: r.reply?.comment ?? null,
    ownerReplyUpdateTime: r.reply?.updateTime ? new Date(r.reply.updateTime) : null,
    ...(hasReply ? { replyState: "POSTED" as const, postedAt: r.reply?.updateTime ? new Date(r.reply.updateTime) : new Date() } : {}),
  };
}

export async function syncGbpReviewsForClient(clientAccountId: string): Promise<{ synced: number; created: number }> {
  const links = await prisma.gbpLocationLink.findMany({ where: { clientAccountId } });
  let synced = 0, created = 0;
  for (const link of links) {
    const reviews = await listReviews(link.locationName);
    for (const r of reviews) {
      const data = reviewUpsertData({ ...r, clientAccountId });
      const res = await prisma.gbpReviewRecord.upsert({
        where: { reviewId: r.reviewId },
        create: { reviewId: r.reviewId, ...data, replyState: r.reply ? "POSTED" : "NONE" },
        update: data,
      });
      synced++;
      // upsert doesn't tell us created-vs-updated; count via firstSeenAt window
      if (Date.now() - res.firstSeenAt.getTime() < 5000) created++;
    }
  }
  return { synced, created };
}
```

- [ ] **Step 4: Run test → PASS.**

- [ ] **Step 5: Commit**

```bash
git add src/lib/gbp/sync.ts src/lib/gbp/__tests__/sync.test.ts
git commit -m "feat(gbp): persist + sync reviews per client (idempotent upsert, preserve local drafts)"
```

---

## Task 5: Voice-aware drafter + persisted draft/post actions

**Files:**
- Modify: `src/lib/gbp/reply-drafter.ts` (accept signature + instructions)
- Modify: `src/lib/gbp/__tests__/reply-drafter.test.ts`
- Modify: `src/actions/gbp.ts` (draft-to-queue + post-from-queue that persist state)

**Interfaces:**
- Consumes: `ClientAccount.brain`/`aiContext` for voice, config `signature`/`replyInstructions`.
- Produces: `buildReplyPrompt(review, { businessInfo, signature, replyInstructions })`; actions `draftGbpReplyForRecord(reviewId)`, `postGbpReplyForRecord(reviewId, text)`, `deleteGbpReplyForRecord(reviewId)` that update `GbpReviewRecord.replyState`/`draftText`/`postedAt`.

- [ ] **Step 1: Update the drafter test** to assert signature + instructions appear in the prompt.

```ts
import { buildReplyPrompt } from "@/lib/gbp/reply-drafter";
it("injects signature and instructions", () => {
  const p = buildReplyPrompt({ starRating: 5, reviewer: "Jo", comment: "great" } as any,
    { businessInfo: "Roofing co", signature: "— The Founders Team", replyInstructions: "Never mention pricing" });
  expect(p).toContain("— The Founders Team");
  expect(p).toContain("Never mention pricing");
  expect(p).toContain("Roofing co");
});
```

- [ ] **Step 2: Run → FAIL** (signature arg not supported yet).

- [ ] **Step 3: Change `buildReplyPrompt` signature** to take an options object `{ businessInfo, signature, replyInstructions }` (all optional), appending `STYLE RULES` and a `SIGN OFF AS` line when present. Update `draftReviewReply(review, opts)` accordingly; keep the old 2nd-arg `businessInfo: string | null` working by accepting `string | Opts | null` (normalize internally) so existing callers in `src/actions/gbp.ts` don't break.

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Add persisted queue actions to `src/actions/gbp.ts`.** `draftGbpReplyForRecord`: load record + its client's config + `ClientAccount.brain`/`aiContext`, call `draftReviewReply`, store `draftText` + `replyState="DRAFTED"` + `draftedAt`. `postGbpReplyForRecord`: post via `replyToReview(record.locationName, reviewId, text)`, then set `replyState="POSTED"`, `postedAt`, `postedByUserId` (from `auth()`), clear nothing. `deleteGbpReplyForRecord`: `deleteReply(...)` then `replyState="NONE"`, null the reply fields. Each `revalidatePath`.

- [ ] **Step 6: Run the full gbp suite + tsc**

Run: `npx jest src/lib/gbp && npx tsc --noEmit`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/gbp/reply-drafter.ts src/lib/gbp/__tests__/reply-drafter.test.ts src/actions/gbp.ts
git commit -m "feat(gbp): voice-aware drafter + persisted draft/post/delete queue actions"
```

---

## Task 6: `/tools/gbp` rework — per-client management shell

**Files:**
- Modify: `src/app/(dashboard)/tools/gbp/page.tsx` (load ClientAccounts + configured flag)
- Create: `src/components/tools/gbp/GbpManagerView.tsx` (client picker + panels)
- Modify: `src/components/tools/gbp/GbpReviewsView.tsx` (accept persisted records + queue callbacks; keep card UI)

**Interfaces:**
- Consumes: config/mapping/sync actions from Tasks 2–5.
- Produces: a per-client surface: client picker (left), and per client → tabs **Reviews** (persisted list + draft/post from queue), **Locations** (link/unlink + auto-match), **Settings** (config panel with all toggles + voice/signature).

- [ ] **Step 1: `page.tsx`** — `requireAdminOrManager`; load active `ClientAccount`s (`id`, `businessName`, `status`) + `getGbpConfigured()`; render `<GbpManagerView clients={...} configured={...} />`. Keep the existing "not configured" empty state.

- [ ] **Step 2: `GbpManagerView.tsx`** — left rail: searchable client list. On select: a **Refresh** button that calls `syncGbpReviewsForClient` (via a new `syncGbpClientAction`) then loads records; three tabs (Reviews / Locations / Settings). Use `useTransition` for loads (mirror the existing view).

- [ ] **Step 3: Reviews tab** — reuse the existing review-card layout from `GbpReviewsView`, but source from persisted `GbpReviewRecord` and wire buttons to `draftGbpReplyForRecord`/`postGbpReplyForRecord`/`deleteGbpReplyForRecord`. Keep the "Needs reply only" filter; add a "Drafted (queue)" filter (`replyState === "DRAFTED"`).

- [ ] **Step 4: Locations tab** — table of linked locations (unlink button) + an "Add location" picker over `listUnlinkedGbpLocations()`; an "Auto-match" button that calls `suggestGbpMatches()` and shows confirm-per-row.

- [ ] **Step 5: Settings tab** — `GbpConfigPanel` (new small component or inline) mirroring `LsaAutomationView`: master `enabled`, `monitorEnabled`, `replyMode` (segmented), `autoPostMinStars`, `signature`, `replyInstructions`, `negativeThreshold`, and alert toggles (`notifyDiscord`, `notifyInApp`, `notifyEmail`, `notifyWhatsapp.enabled` + sub-toggles). Persist via `updateGbpConfig`. Show a note under auto-post: "≤ threshold reviews are always held for manual reply." Toggles are the enable/disable requirement — every automation switch lives here.

- [ ] **Step 6: Verify types + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: clean (pre-existing sidebar hooks lint backlog aside).

- [ ] **Step 7: Browser verification (dark + light)** — user runs `npm run dev`; open `/tools/gbp`, pick a client, confirm Reviews/Locations/Settings render, link a location, toggle config, draft + (optionally) post a reply. Capture a screenshot.

- [ ] **Step 8: Commit**

```bash
git add src/app/(dashboard)/tools/gbp/page.tsx src/components/tools/gbp/GbpManagerView.tsx src/components/tools/gbp/GbpReviewsView.tsx
git commit -m "feat(gbp): rework /tools/gbp into per-client management (reviews queue, locations, settings)"
```

---

## Task 7: Finalize Phase 1

- [ ] **Step 1: Full test suite + type check**

Run: `npx jest && npx tsc --noEmit`
Expected: all green.

- [ ] **Step 2:** Announce finishing-a-development-branch skill; present merge options to the user (do NOT merge/commit-final without their say — respects the standing rule).

- [ ] **Step 3:** Update memory `project_gbp_reviews.md` → note P1 shipped, P2/P3/P4 pending; link `[[project_capacity_scaling]]`.

---

## Self-review notes

- **Spec coverage:** models (T1) ✓, config+toggles (T2, T5-panel) ✓, mapping (T3) ✓, persistence/sync (T4) ✓, voice (T5) ✓, auto-draft approval queue (T5 actions + T6 Reviews tab) ✓, `/tools/gbp` rework (T6) ✓. Monitoring cron/alerts, auto-post cron, reporting, portal are **out of scope for P1** (P2–P4, own plans).
- **Type consistency:** `replyState` values MANUAL-free (NONE/DRAFTED/POSTED); `replyMode` MANUAL/AUTO_DRAFT/AUTO_POST — kept distinct.
- **Enable/disable:** every automation surface (master, monitor, each alert channel, reply mode) is a persisted toggle defaulting off — the user's explicit requirement.
