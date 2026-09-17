# GBP Reputation Manager — Phase 2 (Always-On) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make GBP review handling always-on: a 15-minute polling cron detects new reviews, alerts (WhatsApp + Discord + in-app, negatives first), auto-drafts replies, and auto-posts positive replies per the per-client guardrail — all reusing the P1 config/sync/queue foundation.

**Architecture:** Poll (not push): we deliberately do NOT touch GBP `notificationSetting` because our main account's real-time topic is already owned by AdviceLocal (a vendor). A per-15-min cron (mirrors the LSA scheduler) syncs reviews via the efficient v4 `batchGetReviews`, then alerts + drafts + posts based on `GbpAutomationConfig`. All gated per-client, all off by default.

**Tech Stack:** Next.js 16, TS strict, Prisma 7 + PostgreSQL, node-cron, Jest, `@anthropic-ai/sdk` (Haiku). Alerts reuse `notifyDiscord` + `sendSystemMessageToProject` + the `Notification` model.

**Spec:** `docs/superpowers/specs/2026-09-17-gbp-reputation-manager-design.md`. **Depends on:** P1 (`feat/gbp-reputation-manager`, already merged/available).

## Global Constraints

- **Branch:** continue on `feat/gbp-reputation-manager` (P1) or a fresh `feat/gbp-reputation-p2` off it. Never commit/push/merge without the user asking.
- **Commit trailer:** `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **All per-client, all off by default.** The cron only acts on clients with `enabled && monitorEnabled` (monitor) / `replyMode` (drafting/posting). No shared-path coupling.
- **Auto-post guardrail (non-negotiable):** never auto-post a review with `starRating <= negativeThreshold`, and only when `starRating >= autoPostMinStars`. Negatives are always human-only.
- **Never touch `notificationSetting`** (AdviceLocal owns the topic — see spec).
- **Crons are single-Railway-instance** (documented caveat, like all existing crons). Atomic claims prevent double-posting across overlapping ticks.
- **Alerts never throw** — a failed alert must not break the tick (mirror `notifyLeadEvent`).

---

## Task 1: Alert baseline field (schema)

Prevents an alert storm when a client is first switched on (don't alert on the historical backlog).

**Files:** `prisma/schema.prisma`, migration.

- [ ] **Step 1:** Add to `GbpAutomationConfig`:

```prisma
  monitorBaselineAt DateTime? // set on first monitored sync; older reviews are baselined silent
```

- [ ] **Step 2:** Generate additive SQL (shared prod DB — use the diff+deploy flow, NOT `migrate dev`, which wants a reset due to pre-existing checksum drift):

```bash
mkdir -p "prisma/migrations/20260918090000_gbp_monitor_baseline"
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o "prisma/migrations/20260918090000_gbp_monitor_baseline/migration.sql"
# review the SQL is a single ALTER TABLE ADD COLUMN, then:
npx prisma migrate deploy && npx prisma generate
```

- [ ] **Step 3:** `npx tsc --noEmit` (new field on the client type). Commit.

---

## Task 2: v4 `batchGetReviews` (efficient multi-location fetch)

**Files:** `src/lib/gbp/api.ts`, `src/lib/gbp/__tests__/api.test.ts`.

**Interfaces:**
- Produces: `batchGetReviews(accountName, locationNames): Promise<Map<string, GbpReview[]>>` keyed by full location name; pure helper `groupByAccount(locationNames): Map<accountName, locationName[]>`.

- [ ] **Step 1: Failing test** for `groupByAccount`:

```ts
import { groupByAccount } from "@/lib/gbp/api";
it("groups locations by their parent account", () => {
  const g = groupByAccount(["accounts/1/locations/a", "accounts/1/locations/b", "accounts/2/locations/c"]);
  expect(g.get("accounts/1")).toEqual(["accounts/1/locations/a", "accounts/1/locations/b"]);
  expect(g.get("accounts/2")).toEqual(["accounts/2/locations/c"]);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.** `groupByAccount` splits each `accounts/{a}/locations/{l}` into `accounts/{a}` + full name. `batchGetReviews`:

```ts
/** Group full location resource names by their parent account. */
export function groupByAccount(locationNames: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of locationNames) {
    const acct = n.split("/").slice(0, 2).join("/"); // accounts/{id}
    out.set(acct, [...(out.get(acct) ?? []), n]);
  }
  return out;
}

/** Reviews for up to 10 locations per call via v4 batchGetReviews. */
export async function batchGetReviews(
  accountName: string,
  locationNames: string[]
): Promise<Map<string, GbpReview[]>> {
  const out = new Map<string, GbpReview[]>();
  for (let i = 0; i < locationNames.length; i += 10) {
    const chunk = locationNames.slice(i, i + 10);
    const res = await authed(`${V4}/${accountName}/locations:batchGetReviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationNames: chunk, pageSize: 50, ignoreRatingOnlyReviews: false }),
    });
    const json = (await res.json()) as { locationReviews?: { name?: string; review?: unknown }[] };
    for (const lr of json.locationReviews ?? []) {
      const locName = lr.name ?? "";
      const review = parseReview(lr.review as Parameters<typeof parseReview>[0], locName);
      out.set(locName, [...(out.get(locName) ?? []), review]);
    }
  }
  return out;
}
```
Note: `batchGetReviews` returns each review already tagged with its location `name` (the `locationReviews[].name` is the full location resource). Confirm the exact response shape against a live probe before finalizing (v4 returns `locationReviews: [{ name, review }]`).

- [ ] **Step 4: Run → PASS.** `npx tsc --noEmit`. Commit.

---

## Task 3: Discord channel for GBP

**Files:** `src/lib/notifications/discord.ts`, env docs.

- [ ] **Step 1:** Add to `ENV_VAR_BY_CHANNEL`: `"gbp-reviews": "DISCORD_WEBHOOK_GBP_REVIEWS"` and to the `DiscordChannelKey` union. Missing env = silent no-op (existing behavior).
- [ ] **Step 2:** Document `DISCORD_WEBHOOK_GBP_REVIEWS` in CLAUDE.md env block. `npx tsc --noEmit`. Commit.

---

## Task 4: Notify module (WhatsApp + Discord + in-app)

**Files:** `src/lib/gbp/notify.ts`, `src/lib/gbp/format.ts`, `src/lib/gbp/__tests__/notify.test.ts`.

**Interfaces:**
- Consumes: `GbpAutomationConfig`, `GbpReviewRecord`, `GbpWhatsappNotify`, `notifyDiscord`, `sendSystemMessageToProject`, `prisma` (`ClientAccount.project`, `Notification`).
- Produces: `parseGbpWhatsapp(raw): GbpWhatsappNotify`; `gbpAlertEvent(kind, record): { subject, body }`; `notifyGbpReview({ config, account, record, kind }): Promise<void>` (kind: `"new" | "negative" | "autoPosted"`).

- [ ] **Step 1: Failing test** — gating logic (mirror LSA's `shouldNotify`):

```ts
import { shouldSendWhatsapp } from "@/lib/gbp/notify";
const wa = { enabled: true, onNewReview: false, onNegativeReview: true, onAutoPosted: false };
it("respects per-event whatsapp toggles", () => {
  expect(shouldSendWhatsapp(wa, "negative")).toBe(true);
  expect(shouldSendWhatsapp(wa, "new")).toBe(false);
  expect(shouldSendWhatsapp({ ...wa, enabled: false }, "negative")).toBe(false);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.** `parseGbpWhatsapp` (defensive boolean parse, like `parseNotifyWhatsapp`). `shouldSendWhatsapp(settings, kind)` maps kind→toggle (`new→onNewReview`, `negative→onNegativeReview`, `autoPosted→onAutoPosted`) AND `settings.enabled`. `format.ts` builds `{ subject, body }` per kind (negative gets ⚠️ framing + reviewer + stars + comment snippet + a link hint). `notifyGbpReview`:
  - guard `config.alertsEnabled`;
  - **in-app** (`config.notifyInApp`): `prisma.notification.create` for the client's project owner/members (follow the existing `Notification` shape — type `TASK_CREATED`-style or a new label; reuse whatever LSA/tickets use);
  - **Discord** (`config.notifyDiscord`): `notifyDiscord("gbp-reviews", payload)`;
  - **WhatsApp** (`shouldSendWhatsapp`): resolve `account.project?.id` → `sendSystemMessageToProject({ projectId, body })`;
  - wrap everything in try/catch — never throw.

- [ ] **Step 4: Run → PASS.** Add a test that `notifyGbpReview` with `alertsEnabled:false` sends nothing (mock the three senders). `npx tsc --noEmit`. Commit.

---

## Task 5: Monitor tick (sync + alert new)

**Files:** `src/lib/gbp/scheduler.ts`, `src/lib/gbp/__tests__/scheduler.test.ts`.

**Interfaces:**
- Produces: `tickGbpMonitor(): Promise<{ ran: number; newReviews: number; alerted: number }>`; pure helper `isNegative(stars, threshold)`.

- [ ] **Step 1: Failing test** for the pure guard:

```ts
import { isNegative } from "@/lib/gbp/scheduler";
it("flags reviews at or below threshold as negative", () => {
  expect(isNegative(3, 3)).toBe(true);
  expect(isNegative(4, 3)).toBe(false);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `tickGbpMonitor`.** For each `GbpAutomationConfig` with `enabled && monitorEnabled`:
  1. Load the client's `GbpLocationLink`s; if none, skip.
  2. Sync via `batchGetReviews` grouped by account (upsert like P1 `sync.ts`, dedup on reviewId, preserve local drafts). Refactor P1 `syncGbpReviewsForClient` to optionally use the batch path, or add `syncGbpReviewsBatched(clientAccountId)` and have both share `reviewUpsertData`.
  3. **Baseline:** if `config.monitorBaselineAt` is null → set `alertedAt = now()` on all current records for this client and set `monitorBaselineAt = now()` (silent baseline), then return (no alerts on first run).
  4. Else: select records where `alertedAt IS NULL` (genuinely new since baseline). For each, `notifyGbpReview` with kind `negative` if `isNegative(stars, config.negativeThreshold)` else `new`; set `alertedAt = now()`. Alert negatives first (sort ascending stars).
  - Never throw per-client — wrap each client in try/catch.

- [ ] **Step 4: Run → PASS.** Add a test asserting the first tick baselines silently (no alert calls) and the second tick alerts only `alertedAt IS NULL` rows (mock prisma + `notifyGbpReview`). `npx tsc --noEmit`. Commit.

---

## Task 6: Auto-draft + auto-post ticks

**Files:** `src/lib/gbp/scheduler.ts`, `src/lib/gbp/__tests__/scheduler.test.ts`.

**Interfaces:**
- Produces: `tickGbpAutoDraft()`, `tickGbpAutoPost()`; pure guard `canAutoPost(stars, cfg): boolean`.

- [ ] **Step 1: Failing test** — the guardrail is the critical safety property:

```ts
import { canAutoPost } from "@/lib/gbp/scheduler";
const cfg = { replyMode: "AUTO_POST", autoPostMinStars: 4, negativeThreshold: 3 } as any;
it("auto-posts only >= minStars AND above the negative threshold", () => {
  expect(canAutoPost(5, cfg)).toBe(true);
  expect(canAutoPost(4, cfg)).toBe(true);
  expect(canAutoPost(3, cfg)).toBe(false); // negative — never
  expect(canAutoPost(4, { ...cfg, replyMode: "AUTO_DRAFT" })).toBe(false);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.**
  - `canAutoPost(stars, cfg)`: `cfg.replyMode === "AUTO_POST" && stars >= cfg.autoPostMinStars && stars > cfg.negativeThreshold`.
  - `tickGbpAutoDraft`: for clients with `enabled && replyMode !== MANUAL`, draft `replyState=NONE` records (reuse `draftGbpReplyForRecord` logic or a lib fn) → `DRAFTED`. Cap per tick (e.g. 25) to bound cost.
  - `tickGbpAutoPost`: for clients with `enabled && replyMode=AUTO_POST`, take `DRAFTED` records where `canAutoPost` → **atomic claim** (`updateMany({ where: { reviewId, replyState: "DRAFTED" }, data: { replyState: "POSTED", autoPosted: true, postedAt } })`, check count===1) → then `replyToReview` to Google. If the Google post fails, revert to `DRAFTED` and log. On success, fire `notifyGbpReview(kind:"autoPosted")` if configured.
  - Order matters: draft before post within the cadence, or run auto-post on already-DRAFTED rows from the prior tick.

- [ ] **Step 4: Run → PASS.** `npx tsc --noEmit`. Commit.

---

## Task 7: Register crons

**Files:** `src/lib/scheduler.ts`.

- [ ] **Step 1:** Import `tickGbpMonitor`, `tickGbpAutoDraft`, `tickGbpAutoPost`. Register (mirroring the LSA blocks, each wrapped in try/catch with a `[scheduler] gbp …` log):

```ts
cron.schedule("*/15 * * * *", async () => {
  try {
    const { ran, newReviews, alerted } = await tickGbpMonitor();
    if (ran || newReviews || alerted) console.log(`[scheduler] gbp monitor: ${ran} clients, ${newReviews} new, ${alerted} alerted`);
  } catch (err) { console.error("[scheduler] gbp monitor crashed:", err); }
});
cron.schedule("*/15 * * * *", async () => { /* tickGbpAutoDraft */ });
cron.schedule("*/15 * * * *", async () => { /* tickGbpAutoPost, staggered a minute after draft if needed */ });
```

- [ ] **Step 2:** `npx tsc --noEmit`. Commit.

---

## Task 8: Finalize

- [ ] **Step 1:** `npx jest && npx tsc --noEmit && npm run lint` — all green.
- [ ] **Step 2:** Live smoke via a scratchpad probe: run `tickGbpMonitor()` once against a test-enabled client; confirm reviews sync + (second run) alerts fire. Do NOT enable a real client's auto-post without the user's say-so.
- [ ] **Step 3:** Announce finishing-a-development-branch; present merge options (don't merge/push without the user).
- [ ] **Step 4:** Update memory `project_gbp_reviews.md` → P2 shipped (15-min poll, alerts, auto-post guardrail); P3/P4 pending.

## Self-review notes

- **Spec coverage:** monitoring (T5) ✓, alerts WhatsApp+Discord+in-app negatives-first (T3, T4) ✓, auto-post opt-in tier with ≤threshold guardrail (T6) ✓, per-client gating + off-by-default (all ticks read config) ✓, no `notificationSetting` writes ✓.
- **Safety:** auto-post guardrail has a dedicated test; atomic claim prevents double-post; alerts never throw; baseline prevents first-run alert storm.
- **Consistency:** reuses `notifyDiscord`, `sendSystemMessageToProject`, LSA scheduler + notify patterns; `batchGetReviews` keeps polling within the 300/min-class quota.
- **Out of scope (P3/P4):** reputation reporting dashboard; client portal; review-request generation.
