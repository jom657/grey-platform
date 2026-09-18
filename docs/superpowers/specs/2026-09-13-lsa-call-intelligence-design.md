# LSA Call Intelligence — Design

**Date:** 2026-09-13
**Status:** Approved (brainstorm) — proceeding to plan
**Sub-project of:** LSA feature enhancement (Tier A — official Google Ads API only)

## Summary

Ingest Google Local Services **phone-call** leads, download their **call recording**
via the official API, **transcribe** it on the self-hosted Whisper service, and run
**Haiku** over the transcript to produce a summary + category (WON / LOST /
NEEDS_FOLLOWUP / SPAM) and an optional auto-rate proposal. This is LSArespond's
"answered call" intelligence, built entirely on the official API — no provider
portal.

**Feasibility is proven live (2026-09-13):**
- `local_services_lead_conversation.phone_call_details` returns `call_recording_url`
  + `call_duration_millis` (v22).
- The `ads.google.com/localservicesads/attachment/…` URL downloads as real audio
  (`HTTP 200`, `audio/mpeg`, MP3 frame header) using our OAuth Bearer token.
- The self-hosted transcription service (`transcribeFile()`) is deployed and wired.

## Goals
1. Ingest PHONE_CALL leads' recording URL + duration.
2. Download + transcribe the recording (Whisper), store the transcript.
3. Haiku summary + category per call lead.
4. Extend Auto-Rate to call leads (transcript-based) → `provideLeadFeedback`.
5. Gate all of it behind the (now-real) `rateCallAnalysis` per-client toggle.

## Non-goals (v1)
- In-app audio playback (needs an auth proxy) — deferred.
- Missed-call auto-text / Twilio (Phase 2).
- Multi-call summarization nuance — summarize per lead from its call transcript(s).

## Architecture

### Data model
- **`LsaMessageSource`** enum: add `CALL`.
- **`LsaMessage`**: add `callRecordingUrl String?`, `callDurationMillis Int?`
  (transcript stored in `body`; `direction=INBOUND`, `source=CALL`, `sentAt`=call time).
- **`LsaLead`**: add `callSummary String? @db.Text`, `callCategory String?`
  (WON/LOST/NEEDS_FOLLOWUP/SPAM). Rating reuses existing `ratingProposal`/`rating`.

### API client (`ads-api.ts`)
- `buildConversationsQuery` also selects
  `local_services_lead_conversation.phone_call_details.call_recording_url` +
  `.call_duration_millis` (empty on message convos — harmless).
- `ConversationEntry` gains `callRecordingUrl: string | null`,
  `callDurationMillis: number | null`; `parseConversationRow` maps them.
- New `downloadRecording(url): Promise<Buffer>` — `fetch(url, { Authorization: Bearer <getAccessToken()> })`, error on non-2xx.

### Ingestion (`sync.ts`)
- For PHONE_CALL leads, fetch the conversation (currently skipped) so
  `phone_call_details` is captured. Persist each call conversation as an
  `LsaMessage` (`source=CALL`, `body=""` until transcribed, `callRecordingUrl`,
  `callDurationMillis`, `sentAt`), deduped by `googleConversationId`.

### Pipeline (`call-intel.ts`, new)
`processCallLeadsForCustomer(lsaCustomerId, opts?)`:
1. find CALL messages for this client with a `callRecordingUrl`, empty `body`
   (untranscribed), and `callDurationMillis >= 10_000` (skip <10s — no content),
   capped per run.
2. `downloadRecording` → temp `.mp3` → `transcribeFile(path)` → transcript;
   write it to the `LsaMessage.body`; clean up temp file.
3. once a lead has ≥1 transcript, `summarizeCall(transcript, businessInfo)`
   (Haiku) → `{ summary, category }` → store on `LsaLead`.
4. if `rateCallAnalysis` on, run the existing auto-rate judge on the transcript →
   store proposal (same review-first flow; human submits).
- Never throws into the loop; per-lead try/catch. LLM/transcribe failures skip.

### Scheduler
- `tickLsaCallIntel()` — hourly, for active clients with `rateCallAnalysis=true`,
  calls `processCallLeadsForCustomer` (per-run cap). Registered in
  `src/lib/scheduler.ts`. Manual trigger reuses the Auto-Rate "Analyze" action
  (extended to also process calls) so it's testable on demand.

### Auto-rate (`auto-rate.ts` / `auto-rate-run.ts`)
- `isEligibleForRating` accepts PHONE_CALL leads when a transcript exists.
- `analyzeLeadsForCustomer` builds `conversationText` from the CALL transcript for
  call leads (from message rows for message leads).

### UI (`LeadDetailView`, `LsaAutomationView`)
- Un-disable the **Call lead analysis** toggle (it becomes the real gate for the
  pipeline).
- Call lead detail: show **Duration**, **AI summary**, **Category**, and the
  **transcript** (in the conversation panel as a CALL entry). No audio player v1.
- Call leads appear in the Auto-Rate dialog like message leads.

## Guardrails
- Skip calls < 10s (no content).
- Download + persist transcript promptly — recording URLs may expire; never rely
  on the URL long-term.
- Per-tick cap (cost). Whisper via the self-hosted service (no per-min cost);
  OpenAI fallback if the service is down.
- `provideLeadFeedback` works on call leads (rating is not message-only).
- Gated per client by `rateCallAnalysis` (off by default).

## Testing
- `parseConversationRow` maps `phone_call_details`.
- `summarizeCall` prompt/parse (mock Haiku): category mapping, null on failure.
- call eligibility (pure): duration floor, has-recording, not-transcribed.
- `processCallLeadsForCustomer` (mocked download/transcribe/prisma): transcribes
  eligible, skips short/last, writes transcript + summary, tolerates a throw.
- auto-rate eligibility extended to call leads with transcript.

## Rollout
Additive migration + enum value. `rateCallAnalysis` off by default → no behavior
change until an admin enables it per client. First real run downloads + transcribes;
first `provideLeadFeedback` on a call is the live smoke test.
