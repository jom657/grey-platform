# LSA Call Intelligence — Implementation Plan

> Execute inline. Spec: `docs/superpowers/specs/2026-09-13-lsa-call-intelligence-design.md`.

**Goal:** Ingest LSA phone-call recordings → transcribe (Whisper) → Haiku summary/category → optional auto-rate, gated by `rateCallAnalysis`.

## Global constraints
- Official API only. Recording via `phone_call_details.call_recording_url` (v22, proven). Download with OAuth Bearer.
- Never throw into the pipeline loop; per-lead try/catch. Skip calls <10s.
- `rateCallAnalysis` (existing column) is the gate; off by default. Reuse `transcribeFile()` + Haiku.
- Migration: additive columns + enum value via `migrate diff` + `migrate deploy`. Dev-server restart needed after (stale client).
- tsc + `npx jest src/lib/lsa` green per task; commit trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.

## Tasks
1. **Schema** — `LsaMessageSource.CALL`; `LsaMessage.callRecordingUrl/callDurationMillis`; `LsaLead.callSummary/callCategory`. Migrate + generate.
2. **API client** — `buildConversationsQuery` + `ConversationEntry` + `parseConversationRow` gain `phone_call_details` (recordingUrl, durationMillis); add `downloadRecording(url)`. Test parseConversationRow.
3. **Sync** — persist CALL conversation rows for PHONE_CALL leads (recordingUrl + duration, empty body), deduped by googleConversationId; fetch conversation for call leads.
4. **Summary engine** — `summarizeCall(transcript, businessInfo)` in `call-intel.ts` (Haiku → `{summary, category}`). Pure `parseCallSummary`. Tests.
5. **Pipeline** — `processCallLeadsForCustomer` in `call-intel.ts`: eligible CALL msgs (recording, untranscribed, ≥10s) → download → transcribeFile → store transcript → summarize → store on lead → (if rateCallAnalysis) auto-rate via existing engine. Tests (mock download/transcribe/prisma).
6. **Auto-rate extend** — `isEligibleForRating` accepts PHONE_CALL w/ transcript; `analyzeLeadsForCustomer` builds conversationText from CALL transcript for calls. Tests.
7. **Scheduler** — `tickLsaCallIntel()` (hourly, rateCallAnalysis clients); register in `src/lib/scheduler.ts`. Also wire manual "Analyze" (analyzeClientLsaLeads) to process calls first. Test tick gating.
8. **UI** — un-disable Call lead analysis toggle; LeadDetail shows Duration + AI summary + Category + transcript (CALL message rendered); calls in Auto-Rate. tsc+lint+manual.
