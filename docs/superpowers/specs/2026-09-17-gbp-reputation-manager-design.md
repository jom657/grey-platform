# GBP Reputation Manager — Design Spec

**Date:** 2026-09-17
**Status:** Draft for review
**Branch (planned):** `feat/gbp-reputation-manager` (off `staging`)
**Supersedes/extends:** `2026-09-16-gbp-reviews-tools-design.md` (the shipped v1 flat viewer)

## Goal

Turn the basic agency-wide GBP Reviews viewer into a **per-client, marketable
reputation-management tool**: monitor each client's Google reviews, alert on new
ones (negatives first), draft on-brand AI replies, post them (human-approved or
rules-based auto-post), and prove ROI with a per-client reputation report. Team
manages internally first; clients get a portal view later.

This is the **"Reputation" phase** of the capacity-scaling initiative
(`project_capacity_scaling`), and a sibling of LSA Auto-Reply — it mirrors that
feature's config + sync + scheduler + alert patterns.

## Decisions (locked)

1. **Client anchor:** `ClientAccount` (the hub). It has a 1:1 `project` (→ portal
   access via `clientUsers`), a **Client Brain** (`brain`/`aiContext`) reused for
   reply voice, `status`, and `reviewLink`. All GBP data keys off `clientAccountId`.
2. **Reply voice:** reuse the Client Brain + a GBP-specific signature and reply
   instructions on the per-client config.
3. **Reply automation (per client):** `MANUAL` → `AUTO_DRAFT` (queue, human posts)
   → `AUTO_POST` (rules-based). Default auto-post rule: **auto-post 4–5★, always
   hold ≤3★ for a human.** Auto-post is an opt-in tier.
4. **Alerts:** Discord + in-app + **WhatsApp** (client's linked WA group), negative
   review priority. Email optional, off by default.
5. **Enable/disable everywhere:** per-client master toggle + independent toggles for
   monitoring, each alert channel, auto-draft, and auto-post. **All off by default.**
   Automations stay independent — no shared-path coupling (`feedback_automations_independent`).

## Data model (new Prisma models)

### `GbpLocationLink`
Maps a GBP location to a client. Enables per-client scoping.
- `id`, `locationName` (unique, `accounts/*/locations/*`), `clientAccountId` (FK),
  `title`, `address` (cached), `createdAt`, `updatedAt`.
- Index on `clientAccountId`. `onDelete: Cascade` from ClientAccount.
- Assignment via UI; optional fuzzy auto-match (business name/address) with manual
  confirm, reusing the analytics `resolveMagnetClient` approach.

### `GbpReviewRecord`
Persisted reviews — the backbone for monitoring, alerts, reporting, approval queue.
- `id`, `reviewId` (unique — Google's), `locationName`, `clientAccountId` (FK),
  `reviewer`, `starRating` (Int 1–5), `comment` (Text), `reviewCreateTime`,
  `ownerReplyComment` (Text?), `ownerReplyUpdateTime?`,
  `replyState` (enum `GbpReplyState`: NONE | DRAFTED | POSTED — POSTED covers replies
  already live on Google, whoever wrote them), `draftText` (Text?), `draftedAt?`,
  `postedAt?`, `postedByUserId?`, `autoPosted` (Bool),
  `alertedAt?` (dedup alert sends), `firstSeenAt`, `createdAt`, `updatedAt`.
- Indexes: `(clientAccountId, replyState)`, `(clientAccountId, starRating)`,
  `(clientAccountId, reviewCreateTime)`.

### `GbpAutomationConfig`
Per-client settings (mirrors `LsaAutomationConfig`).
- `id`, `clientAccountId` (unique, FK), `enabled` (master, default false),
  `monitorEnabled` (default false), `replyMode` (enum `GbpReplyMode`:
  MANUAL | AUTO_DRAFT | AUTO_POST, default MANUAL), `autoPostMinStars` (Int, default 4),
  `signature` (String?), `replyInstructions` (Text?),
  `alertsEnabled` (default true), `notifyDiscord` (Bool default false),
  `notifyInApp` (Bool default true), `notifyWhatsapp` (Json? — shape
  `{ enabled, onNewReview, onNegativeReview, onAutoPosted }`),
  `notifyEmail` (Bool default false), `negativeThreshold` (Int default 3 — stars ≤ this
  = negative), `timezone` (default `America/New_York`), timestamps.
- `enabled=false` (default) means the client is fully dormant — no sync, no alerts,
  no drafting. Nothing runs until an admin turns it on. Each sub-toggle gates its own
  behavior independently.

## Backend

- **Reply drafter** (`reply-drafter.ts`): extend `draftReviewReply` to accept the
  client's Brain-derived voice + `signature` + `replyInstructions`, still rating-aware,
  still Haiku with template fallback.
- **Sync** (`gbp/sync.ts`, mirrors `lsa/sync.ts`): `syncGbpReviewsForClient(clientAccountId)`
  — for each linked location, page reviews (existing `listReviews`), upsert
  `GbpReviewRecord` (dedup on `reviewId`), set `replyState=POSTED` when Google shows an
  owner reply, flag records with `firstSeenAt` newly set as "new". **Read-only to
  Google except the reply endpoints.** Idempotent — never re-alerts or re-drafts a seen review.
- **Scheduler** (`gbp/scheduler.ts`, registered in `src/lib/scheduler.ts` alongside the
  LSA/email crons):
  - `tickGbpMonitor` (e.g. every 15 min) — sync + alert for clients with
    `enabled && monitorEnabled`. Alerts negative reviews first.
  - `tickGbpAutoDraft` (e.g. every 10 min) — for `replyMode >= AUTO_DRAFT`, draft
    replies for NONE-state reviews needing a reply, set `replyState=DRAFTED` (queue).
  - `tickGbpAutoPost` (e.g. every 10 min) — for `replyMode=AUTO_POST`, post drafts
    where `starRating >= autoPostMinStars`; ≤ threshold always held for human.
    Atomic claim (updateMany count check) so overlapping ticks can't double-post.
  - All ticks are single-Railway-instance (documented caveat, like existing crons).
- **Alerts** (`gbp/alerts.ts`): reuse `notifyDiscord` (new channel
  `DISCORD_WEBHOOK_GBP_REVIEWS`), in-app `Notification`, and the WhatsApp agent-send
  path to the client's linked WA group (`ClientAccount → project → WhatsappGroup`).
  Each channel gated by its config toggle. Negative reviews get priority framing.
- **Reporting** (`gbp/report.ts`): aggregate `GbpReviewRecord` per client over a window
  — avg rating + trend, review volume, response rate (replied / total), median reply
  turnaround, star distribution. Feeds the report tab and (later) the client portal.

## UI

- **`/tools/gbp` reworked** into per-client management (admin/manager):
  - Client picker (ClientAccount, active first) → selected client's **locations**
    (with link/unlink + auto-match), **reviews** (persisted, filterable: needs-reply,
    negatives), **config panel** (mirrors `LsaAutomationView`: master enable, monitoring,
    reply mode, auto-post rule, voice/signature/instructions, alert channels incl.
    WhatsApp), **approval queue** (DRAFTED reviews → edit → post), and a **reputation
    report** tab.
  - Keep the shipped review card (stars, reviewer, comment, reply, edit/delete) — it
    becomes the per-client review list.
- **Client portal (Phase 4):** a "Reviews" view on the client's project surface — rating
  summary + their reviews + optional approve-reply (CLIENT-gated). Out of scope for the
  first ship.

## Phasing

- **P1 Foundation:** models + migration; client↔location mapping UI; review persistence
  + sync; per-client config (all toggles, voice/signature); auto-draft approval queue
  (manual post). `/tools/gbp` reworked to per-client.
- **P2 Always-on:** monitoring cron + alerts (Discord + in-app + WhatsApp, negatives
  first); auto-post opt-in tier with the ≤3★ guardrail.
- **P3 Proof:** reputation reporting dashboard.
- **P4 Portal:** client-facing reviews view (+ optional client approve).

Each phase ends with working, testable software. Ship P1–P3 as the internal
"marketable v1"; P4 (portal) follows.

## Env

- `DISCORD_WEBHOOK_GBP_REVIEWS` (optional; missing → Discord channel silently skipped).
- Existing `GOOGLE_GBP_*` (project `254973356176`) + WhatsApp creds already present.

## Non-goals (this spec)

- Review generation / review-request campaigns (deferred — separate spec).
- GBP Posts, Q&A, Insights/Performance (separate future Tools pages).
- Multi-Railway-replica cron locking (shared caveat with all existing crons).
- Writing Google's `lead_status` or any GBP field beyond review replies.

## Testing

- Unit: config CRUD + toggle gating; sync upsert/dedup + new-detection; auto-post
  guardrail (never posts ≤ threshold); drafter voice injection; report aggregation;
  alert channel gating (each toggle independently). Mock the GBP API + notifiers.
- Reuse the live probe pattern (scratchpad) for a manual end-to-end check.

## Open items to confirm at plan time

- Cron cadences (15/10/10 min are placeholders).
- Whether the WhatsApp alert targets the client's GC or an internal team group
  (default: client's linked group, matching LSA).
