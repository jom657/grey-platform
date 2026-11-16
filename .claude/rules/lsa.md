---
paths:
  - "src/lib/lsa/**"
  - "src/components/tools/lsa/**"
  - "src/components/lsa/**"
  - "src/components/project/project-lsa/**"
  - "src/actions/lsa*.ts"
---

# LSA auto-reply

Auto-replies to Google Local Services message leads and follows up until the consumer responds — separate from the read-only LSA reporting above. Writes go through the Google Ads API v22 client (`src/lib/lsa/ads-api.ts`): GAQL reads of `local_services_lead` / `local_services_lead_conversation`, plus `appendLeadConversation` (send) and `provideLeadFeedback` (rate a lead good/bad), all authenticated with `developer-token` + `login-customer-id=<MCC>` headers.

- **Unified ingestion** (`src/lib/lsa/sync.ts` → `syncClientLeads`): the single **read-only** writer of `LsaLead` rows + inbound (consumer) `LsaMessage` rows for **every active** client with an LSA id. Deduped by `googleConversationId`; derives lead state (NEW↔RESPONDED) from Google's conversation; **never sends**. Ingestion is decoupled from replying so messages are viewable whether or not auto-reply is on.
- **Scheduling**: three node-cron ticks registered in `src/lib/scheduler.ts`, implemented in `src/lib/lsa/scheduler.ts` — `tickLsaSync` (`*/10 * * * *`) read-only ingestion for active, **not-enabled** clients (view-only); `tickLsaReply` (`*/2 * * * *`) syncs enabled+active clients then sends the first auto-reply to un-replied NEW leads; `tickLsaFollowups` (`* * * * *`) sends due follow-up steps. (Replaced the old single `tickLsaPoller`.)
- **Models**: `LsaAutomationConfig` (per-`lsaCustomerId` settings), `LsaLead` (one row per Google lead — `status` NEW/RESPONDED/BOOKED/ARCHIVED, follow-up state, `firstAutoReplyAt` = the auto-reply idempotency claim, `lastSyncedAt` = sync/quota bookkeeping), `LsaMessage` (message log; inbound deduped by unique `googleConversationId`).
- **Reply drafter** (`src/lib/lsa/reply-drafter.ts`): one `claude -p` on the Claude Code sidecar (`runSidecarPrompt`, skill label `lsa-lead-reply`, Max subscription) personalizes the configured template against the lead's message + business info. **Never the API key.** Falls back to the raw template when the sidecar isn't configured (`CLAUDE_SIDECAR_URL` / `CLAUDE_SIDECAR_TOKEN`), errors or returns nothing, so a send is never blocked. Call summaries (`call-intel.ts`, label `lsa-call-summary`) and auto-rating (`auto-rate.ts`, label `lsa-lead-rating`) run on the sidecar the same way and return null on failure.
- **UI**: admin/manager config page `/tools/lsa` (`src/components/tools/lsa/LsaAutomationView.tsx`) — enable per client, edit templates/follow-ups/business-hours/alerts, and a per-client **read-only message viewer** (`src/components/lsa/LsaInboxView.tsx`, reusable) with a Refresh button. A per-project **LSA** tab (`ProjectLsaTab.tsx`) shows the inbox, manual replies, and BOOKED/ARCHIVED marking.
- **Guardrails**: **active clients only** (`client_status IS DISTINCT FROM false`; cancelled clients drop out of sync + viewer); off by default per client; `MESSAGE` leads only; a consumer/manual reply stops the follow-up sequence; the first auto-reply is claimed atomically via `firstAutoReplyAt` (`updateMany` count check) so overlapping ticks can't double-send.
- **Honest scope**: `BOOKED`/`ARCHIVED` are MagnetOS-internal statuses only — Google's `lead_status` is read-only and never written. The only writes to Google are `appendLeadConversation` (replies) and `provideLeadFeedback` (rating). MESSAGE leads only; call-lead analysis/auto-rating, missed-call SMS, the project-tab adopting `LsaInboxView`, and actions in the Tools viewer are deferred, not built.
