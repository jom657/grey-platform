# LSA Message Sync + Tools Viewer — Design Spec

**Date:** 2026-09-05
**Status:** Approved (design) — pending spec review
**Author:** Jom + Claude
**Builds on:** the LSA Auto-Reply Phase 1 feature (branch `feat/lsa-auto-reply`).

## Summary

Pull every **active** client's Google Local Services **message** leads +
conversations into MagnetOS on a schedule — independent of whether auto-reply
is enabled — and browse them per client in a read-only viewer on `/tools/lsa`.

This unifies lead ingestion: today the auto-reply poller both *pulls* leads and
*replies*, keyed on "does a DB row exist yet." That can't also feed a viewing
surface without the viewing sync suppressing auto-reply. So ingestion is split
from replying: **one sync path** pulls leads for all active clients, and the
auto-reply decision becomes a cheap DB pass guarded by an explicit claim field
(`firstAutoReplyAt`) instead of row-existence.

Chosen over the lower-risk "skip-enabled" alternative (two parallel pull paths)
for **scalability**: one ingestion path centralizes quota governance, gives a
single source of truth + single writer, and decouples reply latency from the
expensive fetch. The refactor touches the already-reviewed poller, but the
feature is **pre-launch** (unmerged, not piloted), so now is the cheapest time.

## Decisions (locked in brainstorming)

- **Approach:** Unified sync (not skip-enabled).
- **Surface order:** Tools-page viewer first; the per-project always-on inbox is
  a fast-follow (out of scope here).
- **Actions:** View-only on the Tools page (no reply/mark/rate there yet).
- **Pull model:** Background sync into the DB; the page reads from the DB. Plus a
  manual **Refresh** button for an on-demand pull of the selected client.
- **Active only:** Only clients with `client_status IS DISTINCT FROM false` are
  synced or shown. Cancelled clients (`client_status === false`) drop out of the
  sync and the viewer going forward; their existing rows are left in place but
  not updated or displayed.
- **Lead type:** MESSAGE leads only (call leads are Phase 1b).

## Prerequisites (already in place)

- Google Ads v22 client (`src/lib/lsa/ads-api.ts`): `searchLeads`,
  `searchLeadConversations`, `appendLeadConversation`, `isAdsReplyConfigured`,
  `leadResourceName`.
- `LsaAutomationConfig` / `LsaLead` / `LsaMessage` models.
- The scheduler (`src/lib/scheduler.ts`) with the existing LSA ticks.
- Active-client convention: magnet `clients.client_status` is a nullable boolean;
  **active = `client_status !== false`** (matches `src/actions/analytics.ts`).

## Data model (additive migration)

- **`LsaLead.firstAutoReplyAt DateTime?`** — the auto-reply claim. Null = the
  first auto-reply has not been attempted. The reply pass claims a lead by
  setting this atomically; replaces "row does not exist" as the send guard.
- **`LsaLead.lastSyncedAt DateTime?`** — last time this lead's conversation was
  pulled. Drives the quota guard (skip re-fetching terminal/unchanged leads).
- **`LsaMessage.googleConversationId`** already exists; inbound (consumer)
  messages are deduped on it. Add `@@unique([googleConversationId])` (Postgres
  allows multiple NULLs, so locally-recorded OUTBOUND rows — which carry a null
  id — are unaffected).

Migration is additive (two nullable columns + one unique index). No existing
column is altered.

## Architecture — unified ingestion + reply pass

### Ownership model
- **`LsaMessage` inbound (consumer) rows** come only from the sync (Google is
  the source of truth), deduped by `googleConversationId`.
- **`LsaMessage` outbound rows** (AUTO_REPLY / FOLLOWUP / MANUAL) are recorded
  locally by whoever sends them (reply pass, follow-up tick, manual reply). The
  sync never records advertiser echoes, so our own replies are never duplicated.
- **`LsaLead` state (NEW ↔ RESPONDED)** is owned by the sync, derived from
  Google's conversation (consumer reply after an advertiser message → RESPONDED,
  which naturally stops the reply pass + follow-up tick). BOOKED / ARCHIVED are
  set only by a human (manual mark) and are never overwritten by the sync.

### `src/lib/lsa/sync.ts` — `syncClientLeads(lsaCustomerId): Promise<SyncResult>`
Read-only. For one client:
1. `searchLeads(lsaCustomerId, window)` → MESSAGE leads only.
2. For each lead that needs it (see Quota), `searchLeadConversations`.
3. Upsert `LsaLead`: create if missing (status NEW), else update
   `status`/`lastMessageAt`/`lastSyncedAt`. Never downgrade a human-set
   BOOKED/ARCHIVED. Set RESPONDED when the conversation shows a consumer reply
   after an advertiser message and the lead is still NEW.
4. Insert inbound (consumer) `LsaMessage` rows deduped by
   `googleConversationId`.
5. Fire a "new lead" / "lead replied" Discord alert **only** when the client has
   an `LsaAutomationConfig` with `alertsEnabled` (view-only clients without a
   config are silent). Returns counts for logging.

Never calls `appendLeadConversation` / `provideLeadFeedback`.

### Scheduler changes (`src/lib/scheduler.ts`)
The existing `tickLsaPoller` is **replaced** by two ticks; `tickLsaFollowups`
is unchanged.

1. **`tickLsaSync`** (`*/10 * * * *`, ~10 min): ingestion for view-only clients.
   `syncClientLeads` for every **active, NOT-enabled** client with an LSA id.
   (Enabled clients are synced every 2 min by `tickLsaReply` below, so syncing
   them here too would just burn quota.) Per-client error isolation; logs
   `synced/leads/failed`. Both ticks call the same `syncClientLeads` — the
   architecture stays unified; this split is purely a quota/latency
   optimization (view-only clients tolerate a 10-min cadence; enabled clients
   need ~2-min freshness for fast first replies).
2. **`tickLsaReply`** (`*/2 * * * *`, 2 min): the cheap reply pass, for
   **active + enabled** clients only. First `syncClientLeads` for the enabled
   clients (keeps first-reply latency ~2 min), then over the just-synced NEW
   leads with `firstAutoReplyAt IS NULL` and no advertiser message yet:
   - Atomically claim: `updateMany({ where: { id, firstAutoReplyAt: null, status: "NEW" }, data: { firstAutoReplyAt: now } })`; proceed only if `count === 1`.
   - Draft (Haiku) → `appendLeadConversation` → record OUTBOUND AUTO_REPLY
     `LsaMessage` → schedule the follow-up sequence (`initialFollowupState`).
   - On send failure after a successful claim: leave `firstAutoReplyAt` set
     (skip — no double send), consistent with the accepted Phase-1 trade-off.
3. **`tickLsaFollowups`** (`* * * * *`): unchanged (enabled + active leads, due
   follow-ups, existing claim).

### Retiring the old poller
`tickLsaPoller` and its `classifyLatestConsumerMessage` reply/new-lead logic
move into `sync.ts` (state derivation) + `tickLsaReply` (send). The
`classifyLatestConsumerMessage` helper is reused for RESPONDED detection.

## Active-only enforcement

A shared helper `listActiveLsaClients()` (in `sync.ts` or reused from the
existing magnet query) runs
`SELECT id, business_name, lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> '' AND client_status IS DISTINCT FROM false`.
Both `tickLsaSync` and `listLsaAccounts` (Tools page) source their client set
from it, so cancelled clients are excluded everywhere. `tickLsaReply` and
`tickLsaFollowups` additionally gate on the client being enabled.

## Quota strategy (15k ops/day, Basic access)

- 1 `searchLeads` per client per sync.
- Fetch conversations only for leads that are **new** (no row yet) or **active**
  (status NEW/RESPONDED) — never for BOOKED/ARCHIVED — and skip leads whose
  `lastSyncedAt` is within a freshness window unless the lead's `lastMessageAt`
  advanced. Cap conversation fetches per client per tick (e.g., 25).
- `tickLsaSync` at 10 min; `tickLsaReply` syncs only enabled clients at 2 min.
- Manual **Refresh** button calls `syncClientLeads` for the selected client
  on demand.

## Tools-page viewer (`/tools/lsa`)

- Extend the existing page: the accounts table gains a way to open a client's
  messages (row click or a "View messages" action) → a read-only two-pane inbox
  (lead list + conversation thread) reading from the DB via new admin actions.
- **New server actions** (`src/actions/lsa-automation.ts`, `requireAdminOrManager`,
  active-client guard): `listClientLsaLeads(lsaCustomerId)`,
  `getClientLsaLeadThread(lsaCustomerId, leadId)`, `refreshClientLsaLeads(lsaCustomerId)`
  (calls `syncClientLeads`). All reject a cancelled client.
- **Reusable component** `src/components/lsa/LsaInboxView.tsx` — a read-only
  inbox (lead list + thread) driven by injected loader functions, so the
  per-project tab can adopt it later. Reuses the `lsa-ui` primitives
  (`LsaPanel`, `LeadStatusChip`, `LeadAvatar`, `relativeTime`).
- View-only: no composer, no mark/rate buttons in this slice.

## Error handling

- Per-client isolation in both ticks (one client's failure doesn't stall the
  rest); per-lead try/catch in the reply pass (unchanged pattern).
- Sync failures are logged and surfaced on the Refresh button (toast), never
  crash the page.
- Missing `GOOGLE_ADS_DEVELOPER_TOKEN` / magnet DB → the ticks no-op and the
  viewer shows an empty/"not configured" state.

## Testing

Unit tests (pure logic, mocked API):
- Reply-claim decision: given synced leads, which need a first reply
  (`firstAutoReplyAt` null + status NEW + no advertiser message).
- "Needs conversation fetch?" predicate (new / active vs terminal / fresh).
- Inbound-only message mapping + `googleConversationId` dedupe.
- `classifyLatestConsumerMessage` reuse for RESPONDED detection (already tested).
- Active-client filter (`client_status !== false`).

Cron + live fetch are integration — verified via `npx tsc --noEmit` and the
Refresh button during the pilot.

## Out of scope (later)

- The per-project always-on inbox adopting `LsaInboxView` (fast-follow).
- Actions from the Tools viewer (reply / mark / rate).
- Call leads, call analysis, auto-rate (Phase 1b).
- Backfilling auto-replies for leads that arrived while a client was disabled
  (enabling stays forward-looking by design).
