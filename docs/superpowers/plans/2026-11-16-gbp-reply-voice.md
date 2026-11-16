# GBP Reply Voice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drafted GBP review replies copy each client's own voice, learned from the replies they wrote on Google themselves.

**Architecture:** One shared query picks "client-written" replies (`ownerReplyComment` set, `postedAt` null). Draft time: up to 5 same-band examples go into the reply prompt, which then drops the house style rules (safety rules stay). Settings: a "Learn from past replies" action summarises ~40 client-written replies into signature + style rules that fill the form unsaved.

**Tech Stack:** Next.js 16 server actions, Prisma 7, `@anthropic-ai/sdk`, Jest, React 19 + shadcn.

**Spec:** `docs/superpowers/specs/2026-11-16-gbp-reply-voice-design.md`

## Global Constraints

- Client-written reply = `GbpReviewRecord.ownerReplyComment` not null AND `postedAt` null. Never learn from or show MagnetOS-posted replies.
- Safety rules always in the reply prompt: don't argue, don't admit fault or legal liability, don't offer specific compensation, never invent facts.
- With no examples, the reply prompt and output are identical to today.
- No schema change, no migration.
- Learn action: `requireAdminOrManager()` + `clientHasFeature(clientAccountId, "tool:gbp")`; needs ≥ 5 client-written replies; samples ≤ 40.
- Draft examples: ≤ 5, each review and reply trimmed to 600 chars.
- UI works in light and dark mode; semantic tokens only.
- Never commit unless the user explicitly asks (CLAUDE.md). Stage specific files only.

## Review Focus

- **Example lookup fails (DB error, mocked prisma without `findMany`)** → drafting must still work with no examples. Test in Task 1.
- **Star-only past reviews (no comment)** → example shows `(no written comment)`, not `null`/empty. Test in Task 1.
- **Very long past replies** → trimmed to 600 chars so the prompt can't balloon. Test in Task 1.
- **Model returns fenced or chatty JSON, or garbage** → fenced/embedded JSON parses; garbage returns an error, never overwrites the form. Test in Task 3.
- **Learned signature is null (client doesn't sign consistently)** → existing form signature is kept, not blanked. Test in Task 3 (parser returns null) + Task 4 (UI keeps value).

---

### Task 1: Client-written reply examples

**Files:**
- Create: `src/lib/gbp/voice-examples.ts`
- Test: `src/lib/gbp/__tests__/voice-examples.test.ts`

**Interfaces:**
- Produces:
  - `type VoiceExample = { starRating: number; review: string; reply: string }`
  - `clientWrittenReplyWhere(clientAccountId: string): Prisma.GbpReviewRecordWhereInput`
  - `ratingBand(stars: number): "positive" | "neutral" | "negative"` (≥4, 3, ≤2)
  - `toVoiceExample(rec: { starRating: number; comment: string | null; ownerReplyComment: string | null }): VoiceExample`
  - `pickVoiceExamples(clientAccountId: string, starRating: number, limit = 5): Promise<VoiceExample[]>`
  - `VOICE_TRIM = 600`

- [ ] **Step 1: Write the failing tests** (mock `@/lib/prisma` with `gbpReviewRecord.findMany`)

```ts
it("client-written filter requires a reply and no MagnetOS post", () => {
  expect(clientWrittenReplyWhere("c1")).toEqual({ clientAccountId: "c1", ownerReplyComment: { not: null }, postedAt: null });
});
it("bands ratings", () => {
  expect([5, 4, 3, 2, 1].map(ratingBand)).toEqual(["positive", "positive", "neutral", "negative", "negative"]);
});
it("star-only reviews read as no written comment", () => {
  expect(toVoiceExample({ starRating: 5, comment: null, ownerReplyComment: "Thanks!" }).review).toBe("(no written comment)");
});
it("trims long text to 600 chars", () => {
  const ex = toVoiceExample({ starRating: 5, comment: "a".repeat(900), ownerReplyComment: "b".repeat(900) });
  expect(ex.review.length).toBeLessThanOrEqual(600);
  expect(ex.reply.length).toBeLessThanOrEqual(600);
});
it("prefers the same band, then fills from any band, capped at the limit", async () => {
  // first findMany (same band) returns 2, second (other bands) returns 5 → result length 5, same-band first
});
it("returns [] when the query throws", async () => {
  db.gbpReviewRecord.findMany.mockRejectedValue(new Error("db down"));
  expect(await pickVoiceExamples("c1", 5)).toEqual([]);
});
```

- [ ] **Step 2: Run** `npx jest src/lib/gbp/__tests__/voice-examples.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/gbp/voice-examples.ts`. Same-band query: `where: { ...clientWrittenReplyWhere(id), starRating: { in: bandStars } }`, `orderBy: [{ reviewCreateTime: "desc" }]`, `take: limit`. If short, second query excludes those ids (`reviewId: { notIn }`), `take: limit - got`. Select only `reviewId, starRating, comment, ownerReplyComment`. Whole function in try/catch → `[]`.

- [ ] **Step 4: Run** the test → PASS.

---

### Task 2: Examples in the reply prompt + callers + cleanup

**Files:**
- Modify: `src/lib/gbp/reply-drafter.ts` (`ReplyDraftOpts`, `buildReplyPrompt`, `draftReviewReply`)
- Modify: `src/actions/gbp.ts` (delete `draftGbpReply` lines 45-62; `draftGbpReplyForRecord` passes examples)
- Modify: `src/lib/gbp/scheduler.ts:94-97` (pass examples)
- Test: `src/lib/gbp/__tests__/reply-drafter.test.ts`, `src/lib/gbp/__tests__/scheduler.test.ts`

**Interfaces:**
- Consumes: `VoiceExample`, `pickVoiceExamples` from Task 1.
- Produces: `ReplyDraftOpts.examples?: VoiceExample[] | null`.

- [ ] **Step 1: Write the failing tests** in `reply-drafter.test.ts`

```ts
const examples = [{ starRating: 5, review: "Great crew", reply: "Hey Sam!! Thanks a ton, see ya next spring 🙌 Mike" }];

it("with examples: includes them, tells the model to match them, drops house style rules", () => {
  const p = buildReplyPrompt(positive, { examples });
  expect(p).toContain("Hey Sam!! Thanks a ton");
  expect(p).toMatch(/match .*length, tone, punctuation/i);
  expect(p).toMatch(/do not copy/i);
  expect(p).not.toMatch(/under 60 words/i);
  expect(p).not.toMatch(/do not use dashes/i);
  expect(p).not.toMatch(/no hashtags, no emojis/i);
});
it("with examples: safety rules stay", () => {
  const p = buildReplyPrompt(negative, { examples });
  expect(p).toMatch(/do not argue/i);
  expect(p).toMatch(/legal liability/i);
  expect(p).toMatch(/compensation/i);
  expect(p).toMatch(/never invent facts/i);
});
it("without examples the prompt is unchanged", () => {
  expect(buildReplyPrompt(positive, { examples: [] })).toBe(buildReplyPrompt(positive));
});
it("does not strip dashes when examples are given", async () => {
  // mock @anthropic-ai/sdk to return "Thanks — see you soon"; with examples → kept; without → "Thanks, see you soon"
});
```

In `scheduler.test.ts`: assert `draftReviewReply` is called with an opts object containing `examples` (mock `@/lib/gbp/voice-examples` → `pickVoiceExamples` resolves `[ex]`).

- [ ] **Step 2: Run** `npx jest src/lib/gbp/__tests__/reply-drafter.test.ts src/lib/gbp/__tests__/scheduler.test.ts` → new tests FAIL.

- [ ] **Step 3: Implement.** In `buildReplyPrompt`, split today's lines into *safety* (3★-or-fewer handling incl. do not argue / fault / compensation, "Never invent facts.") and *style* (60-word cap, "Sound human…", cliché list, dash rule, "No hashtags, no emojis"). With `examples?.length`: keep the opening owner line without the word cap, keep safety lines, replace style lines with: "Match the length, tone, punctuation, greeting, sign-off and emoji use of the owner's past replies below. Do not copy any of them word for word." then a `PAST REPLIES BY THE OWNER:` block, each as `(${starRating}/5) Review: … / Reply: …`. Without examples, emit exactly today's string. `draftReviewReply`: `stripDashes` only when there are no examples. Callers: `const examples = await pickVoiceExamples(rec.clientAccountId, rec.starRating)` (in parallel with the existing `Promise.all` in `draftGbpReplyForRecord`; per review in the scheduler) and pass `examples`. Delete `draftGbpReply` and its now-unused imports (`listReviews` only if nothing else uses it).

- [ ] **Step 4: Run** the two test files plus `npx jest src/actions/__tests__` → PASS. Add `jest.mock("@/lib/gbp/voice-examples", () => ({ pickVoiceExamples: jest.fn().mockResolvedValue([]) }))` to any `src/actions/__tests__/gbp-*.test.ts` that now fails on the import.

---

### Task 3: Learn voice (lib + action)

**Files:**
- Create: `src/lib/gbp/voice-learner.ts`
- Create: `src/actions/gbp-voice.ts`
- Test: `src/lib/gbp/__tests__/voice-learner.test.ts`, `src/actions/__tests__/gbp-voice.test.ts`

**Interfaces:**
- Consumes: `clientWrittenReplyWhere`, `toVoiceExample`, `VoiceExample` (Task 1).
- Produces:
  - `buildVoiceLearnPrompt(examples: VoiceExample[]): string`
  - `parseLearnedVoice(text: string): { signature: string | null; rules: string } | null`
  - `learnVoice(examples: VoiceExample[]): Promise<{ signature: string | null; rules: string } | null>` (model `claude-sonnet-5-5`, `max_tokens: 800`; null on no API key / error / unparseable)
  - Action `learnGbpReplyVoice(clientAccountId: string): Promise<{ signature: string | null; replyInstructions: string; sampleSize: number } | { error: string }>`
  - `LEARN_MIN = 5`, `LEARN_MAX = 40`

- [ ] **Step 1: Write the failing tests**

`voice-learner.test.ts`:
```ts
it("prompt includes every example and asks for JSON with signature + rules", () => {
  const p = buildVoiceLearnPrompt([{ starRating: 1, review: "Late", reply: "So sorry Bob, call me at the shop. Mike" }]);
  expect(p).toContain("So sorry Bob");
  expect(p).toMatch(/"signature"/);
  expect(p).toMatch(/"rules"/);
  expect(p).toMatch(/negative/i); // asks how bad reviews are handled
});
it("parses plain, fenced and embedded JSON", () => {
  expect(parseLearnedVoice('{"signature":"Mike","rules":"Short."}')).toEqual({ signature: "Mike", rules: "Short." });
  expect(parseLearnedVoice('```json\n{"signature":null,"rules":"Short."}\n```')).toEqual({ signature: null, rules: "Short." });
  expect(parseLearnedVoice('Here you go: {"signature":"","rules":"Short."} hope it helps')).toEqual({ signature: null, rules: "Short." });
});
it("rejects garbage or empty rules", () => {
  expect(parseLearnedVoice("no json here")).toBeNull();
  expect(parseLearnedVoice('{"signature":"Mike","rules":"  "}')).toBeNull();
});
```

`gbp-voice.test.ts` (mock prisma `gbpReviewRecord.findMany`, `@/lib/agents/auth`, `@/lib/agencies/features`, `@/lib/gbp/voice-learner`):
```ts
it("refuses a client whose agency lacks tool:gbp (white label)", async () => {
  (clientHasFeature as jest.Mock).mockResolvedValue(false);
  expect(await learnGbpReplyVoice("wl1")).toEqual({ error: "GBP isn't turned on for this client's agency" });
  expect(db.gbpReviewRecord.findMany).not.toHaveBeenCalled();
});
it("needs at least 5 client-written replies", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce(Array(1).fill(rec)).mockResolvedValueOnce(Array(2).fill(rec));
  expect(await learnGbpReplyVoice("c1")).toEqual({ error: "Found 3 replies written by the client. Need at least 5 to learn a voice." });
});
it("queries only client-written replies: up to 10 at ≤3★, the rest at ≥4★, 40 total", async () => {
  // findMany #1: where includes clientWrittenReplyWhere("c1") + starRating { lte: 3 }, take 10 → returns 4
  // findMany #2: where includes clientWrittenReplyWhere("c1") + starRating { gte: 4 }, take 36
});
it("returns the learned voice and sample size", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValueOnce(Array(2).fill(rec)).mockResolvedValueOnce(Array(10).fill(rec));
  (learnVoice as jest.Mock).mockResolvedValue({ signature: "Mike", rules: "Short." });
  expect(await learnGbpReplyVoice("c1")).toEqual({ signature: "Mike", replyInstructions: "Short.", sampleSize: 12 });
});
it("errors when the model gives nothing usable", async () => {
  (learnVoice as jest.Mock).mockResolvedValue(null);
  expect(await learnGbpReplyVoice("c1")).toEqual({ error: "Couldn't learn a voice. Try again." });
});
```

- [ ] **Step 2: Run** `npx jest src/lib/gbp/__tests__/voice-learner.test.ts src/actions/__tests__/gbp-voice.test.ts` → FAIL.

- [ ] **Step 3: Implement.** Prompt asks the model to describe the owner's voice as short bullet rules another writer can follow (greeting, length, tone, punctuation/emoji, recurring phrases, how 4–5★ vs 1–3★ are answered), set `signature` only if most replies end with the same sign-off, never copy customer names into rules, return only `{"signature": string|null, "rules": string}`. Parser: strip code fences, take the first `{…}` span, `JSON.parse`, empty/whitespace signature → null, empty rules → null. Action (`"use server"`): auth → feature check → two `findMany` calls on `clientWrittenReplyWhere(id)`, newest first: up to 10 with `starRating ≤ 3`, then `LEARN_MAX - got` with `starRating ≥ 4` (so bad-review handling is represented even when most reviews are 5★) → map `toVoiceExample` → min check on the combined count → `learnVoice`.

- [ ] **Step 4: Run** the two tests → PASS.

---

### Task 4: "Learn from past replies" button

**Files:**
- Modify: `src/components/tools/gbp/GbpManagerView.tsx` (SettingsTab, Reply voice section ~line 1026)

**Interfaces:**
- Consumes: `learnGbpReplyVoice` (Task 3).

- [ ] **Step 1: Implement.** In the Reply voice section header row add an outline `Button` (`size="sm"`, `Sparkles` icon, label "Learn from past replies", "Learning…" while pending via `useTransition`). On success: `set("replyInstructions", res.replyInstructions)`; `if (res.signature) set("signature", res.signature)` (null keeps the current value); `toast.success(\`Learned from ${res.sampleSize} replies. Review, then Save.\`)`. On error: `toast.error(res.error)`, form untouched. Replace the helper line under the textarea with: "Drafts also copy the client's own past replies automatically. The Client Brain adds brand context."

- [ ] **Step 2: Verify types and lint:** `npx tsc --noEmit` and `npm run lint` → no new errors.

- [ ] **Step 3: Browser check** (user runs `npm run dev`): Tools → GBP → a client → Settings. Click Learn on a client with ≥5 own replies → fields fill, nothing saved until Save; on a client with <5 → error toast. Check the button in light and dark mode.

---

### Final verification

- [ ] `npx jest src/lib/gbp src/actions/__tests__` → all pass.
- [ ] `npx tsc --noEmit` and `npm run lint` clean.
- [ ] Ask the user before committing; if yes, stage only the files above, commit `feat(gbp): copy each client's reply voice from their past replies`.
