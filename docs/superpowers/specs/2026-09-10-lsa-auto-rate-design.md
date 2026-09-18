# LSA Auto-Rate (review-first) — Design

**Date:** 2026-09-10
**Status:** Approved (brainstorm) — pending spec review
**Sub-project of:** LSA feature enhancement (Tier A — official Google Ads API only)
**Follows:** `2026-09-10-lsa-whatsapp-alerts-and-tabbed-config-design.md` (which staged the Auto-Rate *settings*; this spec builds the *logic*).

---

## Summary

Let an AI read a Google Local Services **message lead's** conversation and
**propose** a rating (GOOD/BAD) with a reason, so a human can approve it and
recover Google billing credit for bad leads. **Review-first:** nothing is sent
to Google until a person clicks Submit. A manual "Analyze" button and an
opt-in background sweep both produce proposals; a per-client review dialog on the
Tools page is where they're approved or dismissed.

This makes the **"Enable Auto-Rate" toggle real** (removes the "Coming soon"
disable added when the settings were staged). Full-auto / hybrid auto-submit is
explicitly deferred (v2), but the data model stores a confidence score now so the
hybrid can gate on it later.

Tier A: **message leads only.** Call-lead rating needs recordings (Tier B) and is
out of scope.

---

## Context

- The Google write already exists: `provideLeadFeedback(customerId, leadResource,
  rating: "GOOD" | "BAD", reasonComment?)` in `src/lib/lsa/ads-api.ts` — BAD sends
  `surveyAnswer: "DISSATISFIED"` + `surveyDissatisfied.otherReasonComment`. Enums
  are docs-verified (v22) but not yet live-smoke-tested.
- A human submit path already exists: `submitClientLsaFeedback(lsaCustomerId,
  leadId, rating, reason)` (Tools page) and `submitLsaLeadFeedback` (project) set
  `LsaLead.feedbackSubmitted` + `rating` after a successful `provideLeadFeedback`.
- The staged settings exist on `LsaAutomationConfig`: `rateInstructions` (the
  business rules box), `sensitivity` (Int 0–100, the intensity slider),
  `rateMessageAnalysis` (Bool), `autoRateEnabled` (Bool, currently a disabled
  "Coming soon" toggle), `rateCallAnalysis` (Bool, Tier B, stays disabled).
- Leads + inbound consumer messages are already synced (`syncClientLeads`); the
  conversation text is available from `LsaMessage` rows.
- Consumer name/phone are redacted (Tier A ceiling) — the judgment uses
  conversation text + service, never PII.

---

## Goals

1. AI judgment engine that turns a lead's conversation + business rules +
   intensity into a proposed `{ rating, reasonCategory, rationale, confidence }`.
2. Store the proposal on the lead (review queue), distinct from the
   human-confirmed `feedbackSubmitted`/`rating`.
3. Two ways to generate proposals: a **manual** per-client "Analyze" action and an
   **opt-in background sweep** gated by the now-real `autoRateEnabled`.
4. A **per-client review dialog** on `/tools/lsa` (new "Auto-Rate" button beside
   "Messages") to Submit (→ Google) or Dismiss each proposal.
5. Make the "Enable Auto-Rate" settings toggle functional.

## Non-goals (deferred)

- **Auto-submit / hybrid** (auto-send high-confidence BADs) — v2; confidence is
  stored now to enable it.
- Auto-marking internal `BOOKED`/`ARCHIVED` from the rating.
- Portfolio-wide report page + CSV export.
- Call-lead rating (Tier B).

---

## Architecture

### Components

1. **`src/lib/lsa/auto-rate.ts`** — the engine (pure-ish; no DB).
   - `type RatingReasonCategory = "SPAM" | "OUT_OF_AREA" | "WRONG_SERVICE" | "NOT_SERIOUS" | "VALID"`
   - `type LeadJudgment = { rating: "GOOD" | "BAD"; reasonCategory: RatingReasonCategory; rationale: string; confidence: number }`
   - `judgeLead(input: { conversationText: string; service: string | null; businessInfo: string | null; rateInstructions: string | null; sensitivity: number }): Promise<LeadJudgment | null>`
     - One Haiku call (`claude-haiku-4-5-20251001`) with a strict JSON-output
       prompt; parsed + validated. `VALID` ⇒ `rating: "GOOD"`; the four bad
       categories ⇒ `rating: "BAD"`. `sensitivity` is injected as guidance (higher
       ⇒ lower bar for BAD). Returns `null` on missing API key, empty
       conversation, or parse failure (never guesses).
   - Exported pure helpers for tests: `buildJudgePrompt(...)`,
     `parseJudgment(raw: string): LeadJudgment | null`.

2. **Proposal persistence** — additive columns on `LsaLead`:
   `ratingProposal ("GOOD"|"BAD")`, `ratingReasonCategory`, `ratingRationale
   (@db.Text)`, `ratingConfidence (Int)`, `ratingProposedAt (DateTime)`,
   `ratingDismissedAt (DateTime)`. `feedbackSubmitted`/`rating` (existing) remain
   the human-confirmed outcome.

3. **`src/lib/lsa/auto-rate-run.ts`** — orchestration (DB-facing), reused by the
   manual action and the cron:
   - `analyzeLeadsForCustomer(lsaCustomerId, opts?: { limit?: number }): Promise<{ proposed: number }>`
     — loads eligible leads (see Eligibility), builds each lead's conversation
     text from its `LsaMessage` rows, calls `judgeLead`, writes the proposal.

4. **Server actions** (`src/actions/lsa-automation.ts`, admin-gated):
   - `analyzeClientLsaLeads(lsaCustomerId): Promise<{ ok: true; proposed: number } | { error }>` — manual trigger.
   - `listClientLsaProposals(lsaCustomerId): Promise<AutoRateProposal[]>` — the review queue (un-dismissed, un-submitted proposals).
   - `submitClientLsaRating(lsaCustomerId, leadId): Promise<{ ok: true } | { error }>` — reads the stored proposal, calls `provideLeadFeedback` (rationale → reasonComment), sets `feedbackSubmitted`/`rating`.
   - `dismissClientLsaProposal(lsaCustomerId, leadId): Promise<{ ok: true } | { error }>` — stamps `ratingDismissedAt`.

5. **Background sweep** — `tickLsaAutoRate()` in `src/lib/lsa/scheduler.ts`,
   registered in `src/lib/scheduler.ts` (hourly). For each client with
   `autoRateEnabled && rateMessageAnalysis`, calls `analyzeLeadsForCustomer` with a
   per-tick cap. Skips clients whose `autoRateEnabled` is false. LLM-gated: no key
   ⇒ no-op.

6. **Review dialog** — a new "Auto-Rate" button per row in
   `LsaAutomationView.tsx`, opening a dialog that lists proposals (service,
   preview, proposed GOOD/BAD chip, reason category, rationale, confidence) with
   **Analyze** (calls the manual action), **Submit**, and **Dismiss** per row.

7. **Settings** — un-disable the "Enable Auto-Rate" toggle in the config dialog's
   Auto-Rate tab; wire `autoRateEnabled` into `save()`.

### Data flow (a proposal's life)

```
analyze (manual button OR hourly sweep)
  └─ analyzeLeadsForCustomer(lsaCustomerId)
       ├─ eligible leads (message, has convo, !feedbackSubmitted, no live proposal)
       ├─ judgeLead(convo, businessInfo, rateInstructions, sensitivity)  → GOOD/BAD + reason + confidence
       └─ store proposal on LsaLead (ratingProposal, …, ratingProposedAt)
review dialog → listClientLsaProposals
  ├─ Submit → submitClientLsaRating → provideLeadFeedback(GOOD/BAD, rationale) → feedbackSubmitted=true, rating set
  └─ Dismiss → ratingDismissedAt set (drops out of the queue)
```

---

## Eligibility

A lead is eligible for analysis when:
- `leadType === "MESSAGE"`, and
- it has ≥1 inbound (consumer) `LsaMessage` (real conversation text), and
- `feedbackSubmitted === false` (not already rated on Google), and
- it has no proposal yet **and** was not dismissed (`ratingProposal === null &&
  ratingDismissedAt === null`) — a lead that already carries a proposal or was
  dismissed drops out of both paths in v1 (no re-analysis), and
- the client config has `rateMessageAnalysis === true`.

The background sweep additionally requires `autoRateEnabled === true`. The manual
"Analyze" button ignores `autoRateEnabled` (so you can test before enabling) but
still honors `rateMessageAnalysis` and the per-lead rules above.

> Google's dispute/rating window (leads are "in review" ~48h) is **not** hard-gated
> in v1 — the human reviewer decides. Confirm the live window during pilot; if
> Google rejects an out-of-window submit, the error surfaces on the Submit action.

---

## Sensitivity mapping

`sensitivity` (0–100) is passed to the prompt as a bias: ~0 "only rate BAD when
unmistakable (clear spam/obvious wrong-area)"; ~50 "balanced — rate BAD when the
lead clearly won't convert for this business"; ~100 "aggressive — rate BAD unless
the lead is clearly a real, in-area, in-service prospect." It shifts the model's
threshold, not a post-hoc numeric cutoff (v1). `confidence` is the model's own
0–100 certainty, stored for the future hybrid auto-submit gate.

---

## Error handling

- `judgeLead` returns `null` (no proposal) on any failure — never throws into the
  sweep/analyze loop; each lead is independent.
- `analyzeLeadsForCustomer` catches per-lead errors, logs `[lsa-autorate] …`, and
  continues; returns the count actually proposed.
- `submitClientLsaRating` surfaces `provideLeadFeedback` failures to the UI (like
  the existing `submitClientLsaFeedback`) and does **not** set `feedbackSubmitted`
  on failure, so it can be retried.
- The sweep is best-effort per client (one client's failure doesn't stop others),
  mirroring the existing LSA ticks.

---

## Testing

- **`auto-rate.ts` (pure):** `parseJudgment` (valid JSON → judgment; VALID→GOOD,
  bad categories→BAD; malformed → null; out-of-range confidence clamped);
  `buildJudgePrompt` includes business info + rate instructions + a sensitivity
  line. `judgeLead` with a mocked Anthropic client (happy path, no-key → null,
  parse-failure → null).
- **eligibility (pure):** an `isEligibleForRating(lead, cfg)` predicate covering
  each rule.
- **`analyzeLeadsForCustomer` (mocked prisma + judgeLead):** proposes for eligible
  leads only, skips ineligible, writes the right fields, tolerates a per-lead throw.
- **actions:** `submitClientLsaRating` reuses the tested `provideLeadFeedback`;
  test the proposal→submit wiring + the no-proposal guard with mocks.

No live Google call in CI; `provideLeadFeedback` smoke-tested at pilot.

---

## Rollout / verification

1. Additive migration applied.
2. `autoRateEnabled` defaults false → the sweep does nothing until an admin opts a
   client in; the manual "Analyze" is the safe test path.
3. Manual pilot: on one client, set `rateInstructions`, click **Analyze**, review
   the proposals, Submit one BAD, confirm Google accepts it (live `provideLeadFeedback`
   smoke test) and `feedbackSubmitted` flips.

---

## Open decisions (resolved)

- Autonomy: **review-first** v1; hybrid/full-auto deferred (confidence stored now). ✅
- Trigger: **both** manual button + opt-in background sweep. ✅
- Review UI: **per-client dialog** from the Tools row. ✅
- Data model: **proposal columns on `LsaLead`** (one live proposal per lead). ✅
- GOOD proposals: **surfaced and submittable** (SATISFIED), but BAD is the
  credit-recovery focus. ✅
