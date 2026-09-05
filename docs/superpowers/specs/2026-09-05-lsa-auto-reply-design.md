# LSA Auto-Reply (Phase 1) — Design Spec

**Date:** 2026-09-05
**Status:** Approved (design) — pending spec review
**Author:** Jom + Claude

## Summary

Build a native Google Local Services Ads (LSA) lead-response automation into
MagnetOS, replacing the need for third-party tools like LSArespond / GLS Hero.
Phase 1 covers **message-lead auto-reply with follow-ups**, a per-client config
surface, a per-project lead inbox, lead alerts, and manual lead actions (mark
booked/archived + submit feedback/rating).

This is a build-vs-buy decision resolved in favor of build: MagnetOS already owns
~80% of the required infrastructure (LSA OAuth + verified Google Ads developer
token, the node-cron scheduler, Anthropic, GHL, analytics, email/Discord), and
LSArespond's per-response pricing ($0.50/response) compounds across the agency's
19 LSA accounts. Native also means leads live inside the existing client/project
model rather than a second tool.

## Decisions (locked in brainstorming)

- **Send control:** Auto-send + guardrails (not fully manual, not an approval
  queue). Replies send instantly, but with a per-client enable toggle,
  template-anchored drafts, after-hours rules, and full logging/override in a
  MagnetOS inbox.
- **AI billing:** All-API (Claude Haiku) for Phase 1. The `claude -p` sidecar is
  **not** used for the client-facing reply path — subscription OAuth tokens must
  stay team-facing per Anthropic Consumer ToS, and the sidecar is slower / caps
  poorly for an always-on responder. The reply task is tiny, so Haiku via API is
  effectively free. The sidecar remains a later option for heavy *internal*
  batch summaries (Phase 1b).
- **Rollout:** Off by default. Per-client toggle in the UI. Operator enables the
  test client first, then others.
- **Follow-up cadence:** Configured per client in the UI (count, timings,
  message templates), shipping with sensible defaults. Nothing hardcoded.
- **UI surface:** A dedicated **Tools → LSA Automation** page for per-client
  config/management, plus the conversation **inbox surfaced per project**.
- **Nav placement:** New **"Tools"** sidebar group (there is no Tools group
  today; operational automations currently live in the AI group). LSA Automation
  is its first entry.
- **Phase 1 line:** Messaging automation + manual mark booked/archived + submit
  feedback/rating. AI call summaries and transcription-driven *auto*-rating are
  deferred to Phase 1b. Missed-call SMS (needs Twilio) is Phase 2.

## Prerequisites (verified)

- Google Ads **developer token** exists at **Basic Access** on the Magnet
  Marketing Ads MCC (`6530692280`), tested working against the live API
  (`listAccessibleCustomers` → HTTP 200, 19 accessible customers). Live API
  version is **v22** (v19–v21 already sunset).
- Existing OAuth creds (`GOOGLE_ADS_CLIENT_ID/SECRET/REFRESH_TOKEN`, `adwords`
  scope) work. `GOOGLE_ADS_DEVELOPER_TOKEN` is now in env.
- Existing read-only LSA client (`src/lib/lsa/{oauth,api,types}.ts`) hits
  `localservices` v1. The reply path is a **separate** client against
  `googleads` v22.

## Architecture

### New Google Ads v22 client — `src/lib/lsa/ads-api.ts`
Reuses `getAccessToken()` from `src/lib/lsa/oauth.ts`. Sends `developer-token`
and `login-customer-id: <MCC>` headers. Three operations:
1. **Read leads + conversations** via GAQL against `local_services_lead` and
   `local_services_lead_conversation` (per customer ID).
2. **`appendLeadConversation`** — send a reply into a MESSAGE lead. Replies
   appear inside Google LSA (tagged `ADS_API`).
3. **`provideLeadFeedback`** — submit a lead rating/feedback (for lead-credit).

All calls funnel through one authed-fetch helper mirroring the existing
`authedJson` pattern (server-side error logging, token stripping).

### Data model (Prisma)

- **`LsaAutomationConfig`** — one row per managed LSA account:
  - `lsaCustomerId` (unique), `enabled` (default false)
  - business info + `replyInstructions` (voice/rules for the drafter)
  - `initialTemplate` (string)
  - `followups` (JSON: `[{ delayMinutes: number, template: string }]`)
  - `afterHoursTemplate`, `businessHours` (JSON), `timezone`
  - `noPhoneTemplate`
  - `alertChannel` / alert prefs
  - `sensitivity` (reserved for later auto-rate tuning)
  - timestamps
- **`LsaLead`** — mirror of a Google LSA lead we manage:
  - `googleLeadId` (unique), `lsaCustomerId`, `leadType` (MESSAGE/CALL/…)
  - `contactName`, `phone`, `category`
  - `status` (NEW / RESPONDED / BOOKED / ARCHIVED)
  - `leadCreatedAt` (from Google), `lastMessageAt`
  - `nextFollowupAt` (nullable), `followupIndex` (int, default 0),
    `sequenceComplete` (bool)
  - `feedbackSubmitted` (bool), `rating` (nullable)
- **`LsaMessage`** — conversation entries:
  - `leadId` (FK), `direction` (INBOUND / OUTBOUND)
  - `body`, `source` (LEAD / AUTO_REPLY / FOLLOWUP / MANUAL)
  - `googleConversationId` (nullable), `sentAt`

### Client ↔ project mapping
`LsaLead.lsaCustomerId` ↔ magnet `clients.lsa_customer_id` ↔
`Project.magnetClientId`. The per-project inbox resolves the project's linked
magnet client → its `lsa_customer_id` → filters `LsaLead`. Reuses the existing
mapping approach in `src/lib/magnet/mapping.ts`.

## The reply engine

Two node-cron jobs registered in `src/lib/scheduler.ts` (single-Railway-instance
caveat, same as the existing digest + skill-tick crons — multi-replica would need
DB locking).

1. **Poller** (~2 min interval; only accounts where `enabled = true`):
   - Fetch new/updated MESSAGE leads + their conversations → upsert
     `LsaLead` / `LsaMessage`.
   - **New message lead** → draft reply (Haiku, see below) → `appendLeadConversation`
     → record OUTBOUND `LsaMessage(source=AUTO_REPLY)` → set `nextFollowupAt`
     from `followups[0]`.
   - **Inbound lead reply detected** → set `status=RESPONDED`, clear
     `nextFollowupAt`, fire alert.
2. **Follow-up tick** (per minute):
   - `LsaLead` where `nextFollowupAt <= now` AND status not in
     (RESPONDED, BOOKED) AND `!sequenceComplete` → send `followups[followupIndex]`
     → record OUTBOUND `LsaMessage(source=FOLLOWUP)` → advance `followupIndex`;
     set next `nextFollowupAt` or mark `sequenceComplete`.

### Guardrails
- Per-client `enabled` toggle (master gate).
- MESSAGE leads only (never CALL leads in Phase 1).
- Stop-on-reply and stop-on-booked.
- Max follow-ups = length of `followups`.
- After-hours + no-phone template variants.
- Idempotent sends (dedupe on lead + sequence index; never double-fire).

### Quota
Basic access = 15k operations/day. Only enabled accounts are polled. Pilot runs
one client at ~2 min. Interval/coverage is tuned as accounts are enabled to stay
under quota. (No webhook exists for LSA messages — polling is the only option.)

### AI drafting (Haiku via API)
Prompt = business info + `replyInstructions` + the lead's message, anchored to
the applicable template (`initialTemplate` / `followups[n].template` /
`afterHoursTemplate` / `noPhoneTemplate`). Output constraints: short, on-brand,
no over-promising, no invented facts. Drafting is a single cheap completion.

## UI surfaces

### Tools → LSA Automation (`/tools/lsa`, ADMIN/MANAGER)
- New "Tools" sidebar group; "LSA Automation" is the first entry.
- Table of LSA accounts (from accessible customers / linked magnet clients) with
  an **enable toggle** and a config editor: templates, follow-up cadence,
  business hours + timezone, alert channel, business info / reply instructions.
- This is where the operator enables the test client.

### Per-project LSA tab
- New tab on the project page, gated on the project's linked
  `lsaCustomerId` (mirrors the existing GHL tab pattern).
- Lead list + conversation thread + composer for **manual replies**
  (`source=MANUAL` → `appendLeadConversation`).
- Action buttons: **Mark booked/archived**, **Submit feedback/rating**
  (`provideLeadFeedback`).

### Alerts
New Discord channel (`DISCORD_WEBHOOK_LSA`) + in-app notification, reusing the
existing `notifyDiscord(channel, …)` + notification patterns. Missing env =
silent no-op (same convention as other channels).

## Risks / verification items

1. **Booked/archived write-back is unconfirmed.** `provideLeadFeedback` (rating)
   is confirmed. Whether the Google Ads API exposes a lead *status* write
   (booked/archived) is NOT confirmed and must be verified during planning. If
   unsupported, booked/archived becomes a **MagnetOS-internal status** (drives
   follow-up stop logic) and does NOT sync into Google's LSA UI. No Google write
   will be promised until verified.
2. **No push/webhook** for new LSA messages → polling only; sub-minute response
   (LSArespond's claim) would need aggressive polling. Start at ~2 min for the
   pilot; tighten only if quota math allows.
3. **`provideLeadFeedback` survey-answer semantics** (enum values / required
   fields) to be confirmed against v22 before wiring the rating button.
4. **Single Railway instance** assumption for the cron jobs (documented caveat).

## Testing

Unit tests with a mocked Google Ads API (no live sends):
- Drafting prompt builder (template selection: initial / follow-up / after-hours
  / no-phone).
- Follow-up state machine (advance, stop-on-reply, stop-on-booked, sequence
  completion, idempotency).
- Poller upsert + dedupe logic.
- `LsaAutomationConfig` CRUD.

## Out of scope (later phases)

- **Phase 1b:** pull call recordings → Whisper transcription → AI call summaries
  + daily recap emails + transcription-driven *auto*-rating. (May use the
  sidecar for the heavy internal summaries.)
- **Phase 2:** missed-call auto-text (requires a new Twilio/SMS integration) +
  3-way group chat.
- **Phase 3:** review alerts + Google review backup (requires GBP API).
- CRM sync beyond GHL; budget pacing (overlaps the LeadUp feature set).
