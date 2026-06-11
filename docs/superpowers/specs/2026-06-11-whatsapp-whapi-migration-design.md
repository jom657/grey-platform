# Whapi.Cloud Migration (v1: Reliable Inbound + Group Outbound) — Design

**Status:** Draft
**Date:** 2026-06-11
**Author:** Jom + Claude
**Branch:** `feat/whatsapp-whapi`

## Problem

The current WhatsApp integration runs Baileys (an unofficial WhatsApp Web reverse-engineered library) as an in-process WebSocket inside the Next.js app on Railway. Two structural failure modes make it unreliable:

1. **Railway redeploys kill the persistent socket.** Every deploy, container restart, or OOM event drops the connection. The session is held in the ephemeral filesystem under `.whatsapp-auth/`, so a container recycle often forces a full QR re-pair from the admin.
2. **Meta actively flags reverse-engineered clients.** As of January 2026, enforcement against unofficial libraries intensified; numbers using Baileys-class connections have a documented 2–8 week lifespan before permanent ban under heavy use. Even for our receive-heavy posture, the shared agency number sits in the same risk bucket.

The integration is critical: ~50 client group chats route through one shared business number. When it disconnects, the team loses real-time visibility into client comms, and inbound `/task` and 📌-reaction triggers stop creating work items. The team is currently relying on personal WhatsApp to fill the gaps, which kills the audit trail.

## Goal

Move the connection layer off Baileys onto **Whapi.Cloud** — a hosted WhatsApp gateway that owns the persistent socket, handles session resilience, rotates clean IPs, and exposes a clean REST + webhook API. Replace the in-process socket with a stateless webhook receiver, and add a **group-only outbound composer** inside the existing WhatsApp chat panel so team members can reply from MagnetOS without picking up the phone.

## Non-goals (v1)

- **Attachments (images, PDFs, voice notes)** — text-only outbound. Inbound attachments continue to be summarized as link/MIME metadata (same as today). Full media handling is a v2 feature.
- **1:1 DMs with client contacts** — composer always targets the project's linked group; no recipient picker, no `WhatsappContact` model.
- **Delivered / read receipts** — outbound bubbles show "sent" (✓) on Whapi 2xx, "failed" (⚠ + retry) otherwise. No tri-state ✓/✓✓/blue tracking.
- **Message history backfill on cutover** — old `WhatsappMessage` rows stay in the DB; new rows start flowing in from Whapi at cutover. No retroactive import.
- **Multiple business numbers / multi-tenant Whapi channels** — single shared agency number, single Whapi channel.
- **Outbound rate limiting / quota tracking in-app** — we trust the Whapi dashboard for usage; we don't surface our own quota meter.
- **Inbound message edits / reactions rendering** — we receive the webhook events but don't render them specially in the chat panel beyond the existing "X created a task from this message" affordance.
- **Renaming `/api/whatsapp/*` paths** — Whapi has no brand-string filter (unlike HighLevel), so the existing routes stay.

## Decisions (summary)

| Decision | Choice |
|---|---|
| Connection provider | Whapi.Cloud (hosted) |
| Phone number | **Reuse the existing business number** — Whapi pairs to the same SIM, Baileys session on phone is invalidated. No client re-invite needed. |
| Outbound scope | **Group-only** — composer sends to the project's linked group. |
| Outbound modality | **Text-only.** No attachments in v1. |
| Composer placement | Inside the existing `WhatsappChatPanel` (chat widget WA tab). |
| Delivery status surface | **"Sent" only** — Whapi 2xx → ✓; failure → ⚠ + retry. No delivered / read receipts. |
| Migration strategy | **Feature flag** `WHATSAPP_PROVIDER=baileys\|whapi`. Ship both paths; flip env var to cut over; flip back to roll back. |
| Schema impact | Additive only: `WhatsappMessage.isOutbound`, `WhatsappConnection.providerType` + `whapiChannelId`. `WhatsappGroup` unchanged. |
| History backfill | None. Clean break at cutover. |
| Admin URL | `/admin/whatsapp` stays — content rebuilt for Whapi connect flow. |
| Webhook URL | `POST /api/whatsapp/webhook` (no path namespace — Whapi has no brand-string filter). |
| Webhook security | HMAC verification via `WHAPI_WEBHOOK_SECRET`. Reject any unsigned / mis-signed request. |
| Token storage | Encrypted at rest using the existing `AGENT_ENCRYPTION_KEY` + `src/lib/agents/security/crypto.ts` helper. |
| Provider abstraction | `src/lib/whatsapp/provider/{baileys,whapi}.ts` implementing a shared interface so `message-handler.ts` and downstream code are provider-agnostic. |

## Architecture

```
                     INBOUND                                         OUTBOUND

Client phones      WhatsApp                                  Team types in chat panel
     │            servers                                            │
     ▼                │                                              ▼
Group msg ──────────▶ │ ───▶ Whapi.Cloud ──▶ POST /api/whatsapp/    POST sendWhatsappMessage
                                              webhook (HMAC verify)  server action
                                              │                       │
                                              ▼                       ▼
                                       message-handler           whapiClient.sendTextToGroup
                                       (existing logic,           │
                                        provider-agnostic)        ▼
                                              │                  Whapi REST API
                                              ▼                       │
                                       WhatsappMessage row ─▶ SSE     ▼
                                       AI enrichment (Haiku)          WhatsApp servers ──▶ group
                                       /task & 📌 triggers            │
                                                                      ▼
                                                              (no further webhook event
                                                               consumed for v1 — see
                                                               Non-goals: delivered/read)
```

Boundary between provider and protocol-agnostic code is **`src/lib/whatsapp/provider/types.ts`**:

```ts
export interface WhatsappProvider {
  sendTextToGroup(input: { groupJid: string; body: string }): Promise<{ messageId: string }>;
  getGroups(): Promise<Array<{ jid: string; name: string }>>;
  getConnectionStatus(): Promise<"DISCONNECTED" | "CONFIGURED" | "CONNECTED">;
  getPairingQr(): Promise<{ qrPng: string } | null>; // null when already paired
  disconnect(): Promise<void>;
}
```

`baileys.ts` (already implemented in `connection.ts`) gets refactored behind this interface; `whapi.ts` is the new implementation. The current `message-handler.ts`, `broadcaster.ts`, `ai-task-agent.ts`, all DB writes, and the chat panel remain unchanged in their core logic — they sit downstream of the abstraction.

## Inbound — webhook receiver

**Route:** `POST /api/whatsapp/webhook` (new).

**Security:**
- Verify HMAC-SHA256 of the raw request body against `WHAPI_WEBHOOK_SECRET`. Header name confirmed at implementation time against Whapi's current docs (likely `X-Whapi-Signature` or `Authorization`-equivalent; spec to be locked when wiring up).
- Reject (`401`) any request with missing or mismatched signature.
- If `WHAPI_WEBHOOK_SECRET` is unset, route returns `503` with a clear "not configured" message — fail closed.

**Event types handled in v1:**
- `messages` — new inbound message. Maps to existing `WhatsappMessage` insertion + `/task` / 📌 trigger logic in `message-handler.ts`.
- `groups` — group metadata change (rename, membership). Used to refresh `WhatsappGroup.name` and the admin "list linked groups" page.
- `statuses` — Whapi connection / channel lifecycle event. Used to update `WhatsappConnection.status` so the admin page reflects reality.

**Event types ignored in v1 (silently 200):**
- `messages.update` (edits, reactions) — logged but not rendered in the chat panel.
- `messages.delete` — not surfaced.
- `presence` — not used.
- Anything unknown — logged, 200, no error. Forward-compatible as Whapi adds event types.

**Dedup:**
- `WhatsappMessage.waMessageId @unique` already enforces idempotency at the DB level. The handler catches the Prisma unique-constraint error and treats it as success (Whapi will retry until we 200).
- Return 200 on every successful processing OR confirmed duplicate. Only return 5xx on genuine server failure (DB down, etc.) so Whapi's retry actually helps.

**Provider routing:**
- Inside the route, branch on `process.env.WHATSAPP_PROVIDER`.
- `whapi`: parse + verify + dispatch to `whapiWebhookHandler.handleEvent(...)`.
- `baileys` (or unset): return `410 Gone` with body `{ error: "Whapi webhook receiver is disabled while WHATSAPP_PROVIDER != 'whapi'" }`. Baileys still uses its in-process listener path via `connection.ts`.

## Outbound — send action + composer

**Server action:** `sendWhatsappMessage(projectId: string, body: string)` in `src/actions/whatsapp.ts`.

**Pre-flight checks:**
- `requireProjectMembership(projectId)` — same gate as reading the chat panel.
- Resolve `Project.whatsappGroup` (one per project). If null → return `{ ok: false, error: "No WhatsApp group linked to this project" }`.
- Validate `body.trim().length > 0 && body.length <= 4000` (WhatsApp's hard message cap).
- Read `WHATSAPP_PROVIDER`. If not `whapi`, return `{ ok: false, error: "Outbound sending is not yet enabled for this connection." }` — Baileys outbound is intentionally not implemented (v1 ship target is Whapi).

**Happy path:**
1. Get the active provider via the abstraction: `getProvider()` returns the Whapi instance.
2. Call `provider.sendTextToGroup({ groupJid: group.waGroupId, body })`.
3. On success: insert a `WhatsappMessage` row with:
   - `waMessageId`: from Whapi's response
   - `groupId`: the project's linked group
   - `senderName`: `${currentUser.name} (via MagnetOS)`
   - `senderPhone`: the business number from `WhatsappConnection.phoneNumber`
   - `content`: the message body
   - `isOutbound: true` (new column)
   - `timestamp`: `now()`
4. Broadcast via the existing SSE broadcaster (`broadcaster.ts`).
5. Return `{ ok: true, messageId: <row id> }`.

**Failure path:**
- Catch any error from `provider.sendTextToGroup` (network, Whapi non-2xx, validation).
- Do NOT insert a `WhatsappMessage` row.
- Return `{ ok: false, error: <human-readable string> }`.

**Composer UX in `WhatsappChatPanel.tsx`:**
- Textarea + send button at the bottom of the WA tab, hidden when no group is linked or when `WHATSAPP_PROVIDER !== 'whapi'`.
- Send button disabled when textarea is empty or while a send is in-flight.
- Cmd/Ctrl+Enter sends. Plain Enter inserts a newline (matches the team-chat composer pattern).
- **Optimistic insert:** as soon as send is clicked, a `pending: true` bubble appears in the message list with a faded style + a small spinner.
- On `{ ok: true }`: bubble flips to `sent` (✓ icon, full opacity). The real DB row arrives via SSE shortly after — dedup by matching on the optimistic tempId stored in the SSE payload metadata. (Alternative: skip the SSE round-trip for own-sends and just let the optimistic bubble persist via direct state mutation. Implementation decision during planning.)
- On `{ ok: false }`: bubble flips to `failed` (⚠ icon, retry button + error tooltip). Clicking retry re-fires the send action with the same body.
- Failed bubbles persist in client-side state only — not written to DB. If the user closes the panel, failed messages are lost (acceptable for v1).

## Schema

Additive only:

```prisma
enum WhatsappProviderType {
  BAILEYS
  WHAPI
}

model WhatsappConnection {
  id              String                @id  // singleton "default"
  status          WhatsappStatus        @default(DISCONNECTED)
  phoneNumber     String?
  providerType    WhatsappProviderType  @default(BAILEYS)  // NEW
  whapiChannelId  String?                                   // NEW — Whapi channel identifier when paired
  whapiTokenEnc   String?               @db.Text            // NEW — AES-256-GCM ciphertext via AGENT_ENCRYPTION_KEY
  updatedAt       DateTime              @updatedAt
}

model WhatsappMessage {
  // ... existing fields unchanged
  isOutbound      Boolean               @default(false)     // NEW — true for messages we sent via composer
}
```

`WhatsappGroup` unchanged. `WhatsappStatus` enum unchanged.

Migration name: `add_whapi_provider_to_whatsapp`. Pure additive, no backfill required.

**Token encryption:** Reuses the AES-256-GCM helper at `src/lib/agents/security/crypto.ts` (same one HighLevel uses). Plaintext never persists. Decryption happens lazily inside `WhapiClient.create()` when constructing API requests.

## Admin UI

`/admin/whatsapp` page rebuilt with three cards, gated by `WHATSAPP_PROVIDER`:

1. **Connection card** (top):
   - When `WHATSAPP_PROVIDER === 'baileys'`: legacy Baileys QR / status (existing UI, minor relabel: "Currently connected via legacy Baileys. Migration to Whapi.Cloud available below.").
   - When `WHATSAPP_PROVIDER === 'whapi'`: Whapi connection status (paired / not paired / error), business phone number, "Disconnect" button.

2. **Whapi setup card** (always visible):
   - Whapi API token input. Save → encrypts and stores. Mask on display (`********abcd`).
   - "Pair phone" button → calls server action that hits Whapi `GET /users/login` → returns QR PNG → display modal with the QR. Admin scans with the business phone.
   - Status pill below: "Webhook secret: ✅ configured / ❌ missing", "Webhook URL: `<NEXT_PUBLIC_APP_URL>/api/whatsapp/webhook` (copy to clipboard)".
   - Help text: "Set this URL in your Whapi.Cloud dashboard → Channels → Webhooks."

3. **Linked groups card** (existing — keep as-is):
   - List of `WhatsappGroup` rows, link/unlink, set default subproject. Already protocol-agnostic.

Auth: existing `/admin/whatsapp` already gated to ADMIN role. Keep that.

## Cutover plan

Step-by-step:

1. **Ship the PR.** Both providers exist in code. `WHATSAPP_PROVIDER=baileys` remains the default in Railway env. Nothing changes for users yet.
2. **Admin configures Whapi.** Open `/admin/whatsapp` → Whapi setup card → enter Whapi API token → save.
3. **Set `WHAPI_WEBHOOK_SECRET`** in Railway env. Add the webhook URL to Whapi's dashboard.
4. **Admin pairs the phone.** Click "Pair phone" → scan QR with business phone. Baileys session on the same phone dies automatically (WhatsApp invalidates the prior device pair).
5. **Whapi reports CONNECTED.** Admin verifies inbound test message arrives at `/api/whatsapp/webhook` (Whapi dashboard shows webhook hits).
6. **Flip `WHATSAPP_PROVIDER=whapi`** in Railway env and redeploy. Outbound composer goes live; in-process Baileys listener is skipped at boot.
7. **Watch for one sprint.** Monitor failure rate, missed messages, webhook latency.
8. **Rollback if needed:** flip `WHATSAPP_PROVIDER=baileys`, redeploy, re-scan the QR from `/admin/whatsapp` to re-pair Baileys. ~5 minutes of physical work.
9. **After 2 stable weeks:** Open a follow-up PR that deletes the Baileys code path entirely (the abstraction stays, just with one implementation).

**Downtime window:** ~30 seconds between Baileys death (step 4) and Whapi pairing complete. Messages sent into the GCs during this window may not reach our DB. Acceptable for v1.

## Environment variables

```env
# Provider routing — controls which connection backend is active at boot.
# Defaults to "baileys" so existing deploys keep working until cutover.
WHATSAPP_PROVIDER="baileys"  # or "whapi"

# HMAC shared secret for verifying inbound Whapi webhooks. Generate with
# `openssl rand -hex 32` and paste the same value into Whapi's dashboard
# (Channels → Webhooks → Secret). Required when WHATSAPP_PROVIDER=whapi.
WHAPI_WEBHOOK_SECRET="..."

# Optional fallback API token (overridden by the admin-stored, encrypted
# value in WhatsappConnection.whapiTokenEnc when present). Useful for
# initial bootstrap before the admin UI is reachable, or for CI/preview
# environments.
WHAPI_API_TOKEN="..."
```

Existing `ANTHROPIC_API_KEY` (used by `ai-task-agent.ts` for inbound enrichment) is untouched.

## Files touched

**New (6 files + 1 migration):**
- `src/lib/whatsapp/provider/types.ts` — `WhatsappProvider` interface
- `src/lib/whatsapp/provider/whapi.ts` — Whapi REST client (send, list groups, get QR, disconnect, status)
- `src/lib/whatsapp/provider/baileys.ts` — thin adapter wrapping existing `connection.ts` so it satisfies `WhatsappProvider`
- `src/lib/whatsapp/provider/index.ts` — `getProvider()` factory branching on `WHATSAPP_PROVIDER`
- `src/lib/whatsapp/whapi-webhook-handler.ts` — translates Whapi event payloads → existing `message-handler.ts` calls
- `src/app/api/whatsapp/webhook/route.ts` — HMAC verify + dispatch
- `prisma/migrations/<timestamp>_add_whapi_provider_to_whatsapp/migration.sql`

**Modified (~7 files):**
- `prisma/schema.prisma` — `WhatsappProviderType` enum, two new fields on `WhatsappConnection`, `isOutbound` on `WhatsappMessage`
- `src/lib/whatsapp/connection.ts` — wrap Baileys init in `WHATSAPP_PROVIDER === 'baileys'` guard
- `src/lib/whatsapp/message-handler.ts` — minor: accept events from both Baileys and Whapi paths via the abstraction (likely zero changes if the abstraction is clean, but reserved for surface adjustments)
- `src/actions/whatsapp.ts` — add `sendWhatsappMessage(projectId, text)` server action
- `src/components/chat/whatsapp-chat-panel.tsx` — composer + optimistic state machine for sent/failed bubbles
- `src/components/admin/whatsapp-settings.tsx` — rebuild for Whapi setup card + token input (existing file, verified in repo)
- `src/app/(dashboard)/admin/whatsapp/page.tsx` — minor refactor to pass provider type into the view
- `instrumentation.ts` — only auto-connect Baileys when `WHATSAPP_PROVIDER === 'baileys'`

**Out of scope (deferred):**
- `src/lib/whatsapp/ai-task-agent.ts` — unchanged. Continues to enrich inbound messages regardless of provider.
- `src/lib/whatsapp/broadcaster.ts` — unchanged. SSE fan-out is provider-agnostic.

## Test plan

**Jest (action + handler):**
- `sendWhatsappMessage` happy path — project with linked group → mocks Whapi success → inserts row + returns ok
- `sendWhatsappMessage` no linked group → returns error, no insert
- `sendWhatsappMessage` validation: empty body, body > 4000 chars
- `sendWhatsappMessage` non-member → 403
- `sendWhatsappMessage` provider != whapi → returns error
- Webhook HMAC: valid signature → dispatched, invalid signature → 401, missing secret → 503
- Webhook dedup: replay of same `waMessageId` → 200, no duplicate row

**Manual (cutover staging dry-run):**
1. Spin up a fresh Whapi.Cloud sandbox channel paired to a personal test number.
2. Configure MagnetOS local dev with `WHATSAPP_PROVIDER=whapi` + sandbox token.
3. Send a message from the personal number into a test group with the business number → verify webhook arrives, message appears in chat panel, `/task` reply creates a task, 📌 reaction creates a task with AI enrichment.
4. Send from the composer → verify message arrives in the group on the recipient's WhatsApp.
5. Trigger a network failure mid-send → verify the failed bubble + retry works.
6. Flip `WHATSAPP_PROVIDER=baileys` mid-session → verify outbound composer disappears, no errors thrown.

## Risks

- **Whapi-side outage.** If Whapi.Cloud goes down for hours, inbound + outbound both stop. Mitigation: the rollback to Baileys is the safety valve, but it requires physical phone access. For most agency hours this is workable; out-of-hours outages would be felt.
- **HMAC header drift.** Whapi may change their webhook signing scheme without notice. Mitigation: implementation includes a structured log of HMAC failures so a sudden spike of 401s reveals the issue. The webhook secret card on `/admin/whatsapp` shows the current verification status.
- **First-cutover downtime (~30s)**. Acceptable.
- **Optimistic UI inconsistency.** If the SSE broadcast arrives before the server action's response (race condition), the chat panel might briefly show two bubbles. Mitigation: include the optimistic tempId in both the action's return value and the SSE payload so the panel can dedup.
- **Token theft.** `whapiTokenEnc` encrypted at rest, decrypted in-memory only. Same threat model as HighLevel tokens. Not new.

## Migration safety

- Schema change is purely additive — no data loss, no downtime on deploy.
- `WHATSAPP_PROVIDER` defaults to `baileys` so existing prod stays on Baileys until explicitly flipped.
- Rollback path is one env flip + one phone scan.
- No client-side action required at cutover (same business number = no re-invites).

## Open questions

None blocking. Implementation will lock the Whapi webhook header name and the exact QR-fetch endpoint by checking the live Whapi API docs at planning time — these are mechanical details, not architectural decisions.

## Out of scope (future)

- v2: Attachments (images, PDFs, voice)
- v2: 1:1 DMs with client contacts + composer recipient picker
- v3: Delivered / read receipts in the chat panel
- v3: Inbound message edits & reactions rendered specially in UI
- v3: WhatsApp templates for proactive outbound (e.g., "send completion email" but over WA)
- v3: Multi-tenant per-client Whapi channels (every client gets their own dedicated business number)
