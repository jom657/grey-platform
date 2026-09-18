# LSA Auto-Rate (review-first) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI proposes a GOOD/BAD rating + reason for each LSA message lead; a human approves it in a per-client Auto-Rate dialog to submit to Google (credit recovery). Review-first — nothing reaches Google unattended.

**Architecture:** A pure judgment engine (`auto-rate.ts`, Haiku) turns conversation + business rules + intensity into a `{ reasonCategory, rationale, confidence }` → derived GOOD/BAD. An orchestrator (`auto-rate-run.ts`) writes proposals onto `LsaLead`. A manual server action and an opt-in hourly cron both call the orchestrator. A per-client dialog on `/tools/lsa` lists proposals with Submit (reuses `provideLeadFeedback`) / Dismiss. The staged "Enable Auto-Rate" toggle becomes real.

**Tech Stack:** Next.js 16 / React 19 / TS strict, Prisma 7 + PostgreSQL, `@anthropic-ai/sdk` (Haiku `claude-haiku-4-5-20251001`), node-cron, shadcn/ui, jest.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-09-10-lsa-auto-rate-design.md`.
- **Review-first:** no code path may call `provideLeadFeedback` except the human-triggered `submitClientLsaRating` action. The engine and sweep only ever write a *proposal* to the DB.
- **Tier A / message leads only.** Judgment uses conversation text + service — never customer name/phone (redacted).
- The judgment engine must **never throw** into the analyze/sweep loop — return `null` (no proposal) on any failure (no API key, empty conversation, parse error).
- `autoRateEnabled` defaults false. The **background sweep** requires it; the **manual "Analyze"** button ignores it (honoring only `rateMessageAnalysis` + per-lead eligibility) so it's testable before enabling.
- Reuse existing patterns: `requireActiveLsaClient` / `loadClientOwnedLead` guards, the `submitClientLsaFeedback` → `provideLeadFeedback` shape, `revalidatePath(TOOLS_PATH)`.
- Prisma migration: additive columns only; author via `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script` then `npx prisma migrate deploy` + `npx prisma generate`. Shared dev+prod DB.
- Commit trailer: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`; prefix `feat(lsa):`. Never push.
- `npx jest <path>` to run one file; `npx tsc --noEmit` to type-check; `npm run lint`.

---

### Task 1: Proposal columns + migration

**Files:**
- Modify: `prisma/schema.prisma` (model `LsaLead`)
- Create (generated): `prisma/migrations/20260910140000_lsa_auto_rate_proposal/migration.sql`

**Interfaces:**
- Produces on `LsaLead`: `ratingProposal String?`, `ratingReasonCategory String?`, `ratingRationale String? @db.Text`, `ratingConfidence Int?`, `ratingProposedAt DateTime?`, `ratingDismissedAt DateTime?`.

- [ ] **Step 1: Add columns** — in `model LsaLead`, after the existing `rating String?` line, add:

```prisma
  ratingProposal       String?   // AI proposal: "GOOD" | "BAD" (pre-submit)
  ratingReasonCategory String?   // SPAM | OUT_OF_AREA | WRONG_SERVICE | NOT_SERIOUS | VALID
  ratingRationale      String?   @db.Text
  ratingConfidence     Int?      // 0-100 (for the future hybrid auto-submit gate)
  ratingProposedAt     DateTime?
  ratingDismissedAt    DateTime?
```

- [ ] **Step 2: Validate** — Run: `npx prisma validate` → Expected: "valid 🚀".

- [ ] **Step 3: Author SQL**

```bash
mkdir -p prisma/migrations/20260910140000_lsa_auto_rate_proposal
npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/20260910140000_lsa_auto_rate_proposal/migration.sql
```
Confirm the file is only `ALTER TABLE "LsaLead" ADD COLUMN ...` (six additive columns).

- [ ] **Step 4: Apply + regenerate** — Run: `npx prisma migrate deploy && npx prisma generate`.

- [ ] **Step 5: Type-check** — Run: `npx tsc --noEmit` → Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260910140000_lsa_auto_rate_proposal/migration.sql
git commit -m "feat(lsa): LsaLead columns for auto-rate proposals

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Judgment engine (`auto-rate.ts`)

**Files:**
- Create: `src/lib/lsa/auto-rate.ts`
- Create: `src/lib/lsa/__tests__/auto-rate.test.ts`

**Interfaces:**
- Produces:
  - `type RatingReasonCategory = "SPAM" | "OUT_OF_AREA" | "WRONG_SERVICE" | "NOT_SERIOUS" | "VALID"`
  - `type LeadJudgment = { rating: "GOOD" | "BAD"; reasonCategory: RatingReasonCategory; rationale: string; confidence: number }`
  - `buildJudgePrompt(input: { conversationText: string; service: string | null; businessInfo: string | null; rateInstructions: string | null; sensitivity: number }): string`
  - `parseJudgment(raw: string): LeadJudgment | null`
  - `isEligibleForRating(lead: { leadType: string; feedbackSubmitted: boolean; ratingProposal: string | null; ratingDismissedAt: Date | null }, cfg: { rateMessageAnalysis: boolean }, hasConversation: boolean): boolean`
  - `judgeLead(input: {...same as buildJudgePrompt...}): Promise<LeadJudgment | null>`

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/auto-rate.test.ts`:

```ts
import {
  buildJudgePrompt,
  parseJudgment,
  isEligibleForRating,
} from "@/lib/lsa/auto-rate";

describe("buildJudgePrompt", () => {
  it("includes business info, rate instructions and a sensitivity line", () => {
    const p = buildJudgePrompt({
      conversationText: "Consumer: hi",
      service: "HVAC",
      businessInfo: "We serve Austin only.",
      rateInstructions: "Archive out-of-area leads.",
      sensitivity: 70,
    });
    expect(p).toContain("We serve Austin only.");
    expect(p).toContain("Archive out-of-area leads.");
    expect(p).toContain("70");
    expect(p).toContain("HVAC");
  });
});

describe("parseJudgment", () => {
  it("maps VALID → GOOD", () => {
    const j = parseJudgment(
      '{"reasonCategory":"VALID","rationale":"real customer","confidence":90}'
    );
    expect(j).toEqual({
      rating: "GOOD",
      reasonCategory: "VALID",
      rationale: "real customer",
      confidence: 90,
    });
  });
  it("maps a bad category → BAD", () => {
    const j = parseJudgment(
      '{"reasonCategory":"OUT_OF_AREA","rationale":"in Dallas","confidence":80}'
    );
    expect(j?.rating).toBe("BAD");
    expect(j?.reasonCategory).toBe("OUT_OF_AREA");
  });
  it("tolerates surrounding prose and clamps confidence", () => {
    const j = parseJudgment(
      'Here you go: {"reasonCategory":"SPAM","rationale":"bot","confidence":150}'
    );
    expect(j?.rating).toBe("BAD");
    expect(j?.confidence).toBe(100);
  });
  it("returns null for an unknown category", () => {
    expect(
      parseJudgment('{"reasonCategory":"NOPE","rationale":"x","confidence":50}')
    ).toBeNull();
  });
  it("returns null for malformed JSON", () => {
    expect(parseJudgment("not json")).toBeNull();
  });
});

describe("isEligibleForRating", () => {
  const base = {
    leadType: "MESSAGE",
    feedbackSubmitted: false,
    ratingProposal: null as string | null,
    ratingDismissedAt: null as Date | null,
  };
  const cfg = { rateMessageAnalysis: true };
  it("true for a fresh message lead with a conversation", () => {
    expect(isEligibleForRating(base, cfg, true)).toBe(true);
  });
  it("false without a conversation", () => {
    expect(isEligibleForRating(base, cfg, false)).toBe(false);
  });
  it("false when already submitted", () => {
    expect(isEligibleForRating({ ...base, feedbackSubmitted: true }, cfg, true)).toBe(false);
  });
  it("false when a proposal already exists", () => {
    expect(isEligibleForRating({ ...base, ratingProposal: "BAD" }, cfg, true)).toBe(false);
  });
  it("false when dismissed", () => {
    expect(isEligibleForRating({ ...base, ratingDismissedAt: new Date() }, cfg, true)).toBe(false);
  });
  it("false when message analysis is off", () => {
    expect(isEligibleForRating(base, { rateMessageAnalysis: false }, true)).toBe(false);
  });
  it("false for a non-message lead", () => {
    expect(isEligibleForRating({ ...base, leadType: "PHONE_CALL" }, cfg, true)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails** — Run: `npx jest src/lib/lsa/__tests__/auto-rate.test.ts` → FAIL (module missing).

- [ ] **Step 3: Write the implementation**

Create `src/lib/lsa/auto-rate.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";

export type RatingReasonCategory =
  | "SPAM"
  | "OUT_OF_AREA"
  | "WRONG_SERVICE"
  | "NOT_SERIOUS"
  | "VALID";

export type LeadJudgment = {
  rating: "GOOD" | "BAD";
  reasonCategory: RatingReasonCategory;
  rationale: string;
  confidence: number;
};

const CATEGORIES: RatingReasonCategory[] = [
  "SPAM",
  "OUT_OF_AREA",
  "WRONG_SERVICE",
  "NOT_SERIOUS",
  "VALID",
];

function sensitivityGuidance(s: number): string {
  if (s <= 33)
    return "Be conservative: only rate BAD when the lead is unmistakably invalid (clear spam, or plainly out of area / wrong service).";
  if (s >= 67)
    return "Be aggressive: rate BAD unless the lead is clearly a real, in-area, in-service prospect.";
  return "Be balanced: rate BAD when the lead clearly will not convert for this business.";
}

export function buildJudgePrompt(input: {
  conversationText: string;
  service: string | null;
  businessInfo: string | null;
  rateInstructions: string | null;
  sensitivity: number;
}): string {
  return [
    "You classify a Google Local Services Ads MESSAGE lead to decide whether the business should dispute it for a billing credit.",
    "Pick ONE reasonCategory:",
    "- SPAM: bot / not a real inquiry.",
    "- OUT_OF_AREA: outside the business's service area.",
    "- WRONG_SERVICE: wants a service the business does not offer.",
    "- NOT_SERIOUS: real person but no genuine intent (tire-kicker, wrong number).",
    "- VALID: a legitimate prospect worth keeping (do NOT dispute).",
    `Intensity: ${input.sensitivity}/100. ${sensitivityGuidance(input.sensitivity)}`,
    input.service ? `\nSERVICE: ${input.service}` : "",
    input.businessInfo ? `\nBUSINESS INFO:\n${input.businessInfo}` : "",
    input.rateInstructions ? `\nBUSINESS RATING RULES:\n${input.rateInstructions}` : "",
    `\nCONVERSATION:\n${input.conversationText}`,
    '\nReturn ONLY JSON: {"reasonCategory": "...", "rationale": "<one sentence>", "confidence": <0-100>}',
  ].join("\n");
}

export function parseJudgment(raw: string): LeadJudgment | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const r = obj as Record<string, unknown>;
  const category = r.reasonCategory;
  if (typeof category !== "string" || !CATEGORIES.includes(category as RatingReasonCategory)) {
    return null;
  }
  const reasonCategory = category as RatingReasonCategory;
  const rationale = typeof r.rationale === "string" ? r.rationale : "";
  const rawConf = typeof r.confidence === "number" ? r.confidence : 0;
  const confidence = Math.max(0, Math.min(100, Math.round(rawConf)));
  return {
    rating: reasonCategory === "VALID" ? "GOOD" : "BAD",
    reasonCategory,
    rationale,
    confidence,
  };
}

export function isEligibleForRating(
  lead: {
    leadType: string;
    feedbackSubmitted: boolean;
    ratingProposal: string | null;
    ratingDismissedAt: Date | null;
  },
  cfg: { rateMessageAnalysis: boolean },
  hasConversation: boolean
): boolean {
  return (
    lead.leadType === "MESSAGE" &&
    hasConversation &&
    !lead.feedbackSubmitted &&
    lead.ratingProposal === null &&
    lead.ratingDismissedAt === null &&
    cfg.rateMessageAnalysis
  );
}

export async function judgeLead(input: {
  conversationText: string;
  service: string | null;
  businessInfo: string | null;
  rateInstructions: string | null;
  sensitivity: number;
}): Promise<LeadJudgment | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !input.conversationText.trim()) return null;
  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 400,
      messages: [{ role: "user", content: buildJudgePrompt(input) }],
    });
    const text = res.content.find((b) => b.type === "text")?.text ?? "";
    return parseJudgment(text);
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes** — Run: `npx jest src/lib/lsa/__tests__/auto-rate.test.ts` → PASS.

- [ ] **Step 5: Type-check** — Run: `npx tsc --noEmit` → PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/auto-rate.ts src/lib/lsa/__tests__/auto-rate.test.ts
git commit -m "feat(lsa): auto-rate judgment engine (Haiku, review-first)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Orchestration (`auto-rate-run.ts`)

**Files:**
- Create: `src/lib/lsa/auto-rate-run.ts`
- Create: `src/lib/lsa/__tests__/auto-rate-run.test.ts`

**Interfaces:**
- Consumes: `judgeLead`, `isEligibleForRating` (Task 2); `humanizeService` (`@/lib/lsa/format`); `prisma`.
- Produces: `analyzeLeadsForCustomer(lsaCustomerId: string, opts?: { limit?: number }): Promise<{ proposed: number }>`.

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/auto-rate-run.test.ts`:

```ts
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { judgeLead } from "@/lib/lsa/auto-rate";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/auto-rate", () => ({
  ...jest.requireActual("@/lib/lsa/auto-rate"),
  judgeLead: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaAutomationConfig: { findUnique: jest.fn() },
    lsaLead: { findMany: jest.fn(), update: jest.fn() },
    lsaMessage: { findMany: jest.fn() },
  },
}));

const mockJudge = judgeLead as jest.Mock;
const p = prisma as unknown as {
  lsaAutomationConfig: { findUnique: jest.Mock };
  lsaLead: { findMany: jest.Mock; update: jest.Mock };
  lsaMessage: { findMany: jest.Mock };
};

beforeEach(() => jest.clearAllMocks());

it("returns 0 when the config disables message analysis", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: false,
    sensitivity: 50,
  });
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(0);
  expect(p.lsaLead.findMany).not.toHaveBeenCalled();
});

it("proposes for an eligible lead and writes the fields", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: true,
    sensitivity: 50,
    businessInfo: "bi",
    rateInstructions: "ri",
  });
  p.lsaLead.findMany.mockResolvedValue([
    {
      id: "lead1",
      leadType: "MESSAGE",
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
      serviceId: "job_type_id_hvac",
      messages: [{ direction: "INBOUND", body: "I need help" }],
    },
  ]);
  mockJudge.mockResolvedValue({
    rating: "BAD",
    reasonCategory: "SPAM",
    rationale: "bot",
    confidence: 88,
  });
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(1);
  expect(p.lsaLead.update).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: "lead1" },
      data: expect.objectContaining({
        ratingProposal: "BAD",
        ratingReasonCategory: "SPAM",
        ratingConfidence: 88,
      }),
    })
  );
});

it("skips a lead when the engine returns null (no write)", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: true,
    sensitivity: 50,
  });
  p.lsaLead.findMany.mockResolvedValue([
    {
      id: "lead1",
      leadType: "MESSAGE",
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
      serviceId: null,
      messages: [{ direction: "INBOUND", body: "hi" }],
    },
  ]);
  mockJudge.mockResolvedValue(null);
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(0);
  expect(p.lsaLead.update).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run test to verify it fails** — Run: `npx jest src/lib/lsa/__tests__/auto-rate-run.test.ts` → FAIL (module missing).

- [ ] **Step 3: Write the implementation**

Create `src/lib/lsa/auto-rate-run.ts`:

```ts
import prisma from "@/lib/prisma";
import { LsaMessageDirection } from "@prisma/client";
import { humanizeService } from "./format";
import { judgeLead, isEligibleForRating } from "./auto-rate";

const DEFAULT_LIMIT = 25;

/**
 * Judge eligible MESSAGE leads for one LSA account and persist a proposal on
 * each. Never sends to Google — proposals await human submit. Per-lead errors
 * are swallowed so one bad lead can't abort the batch.
 */
export async function analyzeLeadsForCustomer(
  lsaCustomerId: string,
  opts?: { limit?: number }
): Promise<{ proposed: number }> {
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg || !cfg.rateMessageAnalysis) return { proposed: 0 };

  const leads = await prisma.lsaLead.findMany({
    where: {
      lsaCustomerId,
      leadType: "MESSAGE",
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
    },
    orderBy: { lastMessageAt: "desc" },
    take: opts?.limit ?? DEFAULT_LIMIT,
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });

  let proposed = 0;
  for (const lead of leads) {
    try {
      const hasConversation = lead.messages.some(
        (m) => m.direction === LsaMessageDirection.INBOUND && m.body.trim().length > 0
      );
      if (!isEligibleForRating(lead, cfg, hasConversation)) continue;

      const conversationText = lead.messages
        .map((m) => `${m.direction === LsaMessageDirection.INBOUND ? "Consumer" : "Business"}: ${m.body}`)
        .join("\n");

      const judgment = await judgeLead({
        conversationText,
        service: humanizeService(lead.serviceId),
        businessInfo: cfg.businessInfo,
        rateInstructions: cfg.rateInstructions,
        sensitivity: cfg.sensitivity,
      });
      if (!judgment) continue;

      await prisma.lsaLead.update({
        where: { id: lead.id },
        data: {
          ratingProposal: judgment.rating,
          ratingReasonCategory: judgment.reasonCategory,
          ratingRationale: judgment.rationale,
          ratingConfidence: judgment.confidence,
          ratingProposedAt: new Date(),
        },
      });
      proposed += 1;
    } catch (err) {
      console.error(
        `[lsa-autorate] lead ${lead.id} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { proposed };
}
```

- [ ] **Step 4: Run test to verify it passes** — Run: `npx jest src/lib/lsa/__tests__/auto-rate-run.test.ts` → PASS.

- [ ] **Step 5: Type-check** — Run: `npx tsc --noEmit` → PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/auto-rate-run.ts src/lib/lsa/__tests__/auto-rate-run.test.ts
git commit -m "feat(lsa): analyze eligible leads and persist rating proposals

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Server actions (analyze / list / submit / dismiss)

**Files:**
- Modify: `src/actions/lsa-automation.ts`

**Interfaces:**
- Consumes: `analyzeLeadsForCustomer` (Task 3); existing `requireActiveLsaClient`, `loadClientOwnedLead`, `provideLeadFeedback`, `leadResourceName`, `humanizeService`, `TOOLS_PATH`.
- Produces:
  - `type AutoRateProposal = { leadId: string; googleLeadId: string; service: string | null; preview: string | null; proposal: "GOOD" | "BAD"; reasonCategory: string; rationale: string; confidence: number; proposedAt: string | null }`
  - `analyzeClientLsaLeads(lsaCustomerId): Promise<{ ok: true; proposed: number } | { error: string }>`
  - `listClientLsaProposals(lsaCustomerId): Promise<AutoRateProposal[]>`
  - `submitClientLsaRating(lsaCustomerId, leadId): Promise<{ ok: true } | { error: string }>`
  - `dismissClientLsaProposal(lsaCustomerId, leadId): Promise<{ ok: true } | { error: string }>`

- [ ] **Step 1: Add the imports + actions**

At the top of `src/actions/lsa-automation.ts`, add to the existing `@/lib/lsa/...` imports:

```ts
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { humanizeService } from "@/lib/lsa/format";
```

Append these actions at the end of the file:

```ts
/* ---- Admin (Tools page) Auto-Rate (review-first) ---- */

export type AutoRateProposal = {
  leadId: string;
  googleLeadId: string;
  service: string | null;
  preview: string | null;
  proposal: "GOOD" | "BAD";
  reasonCategory: string;
  rationale: string;
  confidence: number;
  proposedAt: string | null;
};

export async function analyzeClientLsaLeads(
  lsaCustomerId: string
): Promise<{ ok: true; proposed: number } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  try {
    const { proposed } = await analyzeLeadsForCustomer(lsaCustomerId);
    revalidatePath(TOOLS_PATH);
    return { ok: true, proposed };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Analysis failed" };
  }
}

export async function listClientLsaProposals(
  lsaCustomerId: string
): Promise<AutoRateProposal[]> {
  await requireActiveLsaClient(lsaCustomerId);
  const leads = await prisma.lsaLead.findMany({
    where: {
      lsaCustomerId,
      ratingProposal: { not: null },
      ratingDismissedAt: null,
      feedbackSubmitted: false,
    },
    orderBy: { ratingProposedAt: "desc" },
    take: 100,
    include: { messages: { orderBy: { sentAt: "desc" }, take: 1 } },
  });
  return leads.map((l) => ({
    leadId: l.id,
    googleLeadId: l.googleLeadId,
    service: humanizeService(l.serviceId),
    preview: l.messages[0]?.body ?? null,
    proposal: (l.ratingProposal as "GOOD" | "BAD") ?? "BAD",
    reasonCategory: l.ratingReasonCategory ?? "",
    rationale: l.ratingRationale ?? "",
    confidence: l.ratingConfidence ?? 0,
    proposedAt: l.ratingProposedAt?.toISOString() ?? null,
  }));
}

export async function submitClientLsaRating(
  lsaCustomerId: string,
  leadId: string
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadClientOwnedLead(lsaCustomerId, leadId);
  if (lead.ratingProposal !== "GOOD" && lead.ratingProposal !== "BAD") {
    return { error: "No proposal to submit for this lead" };
  }
  const rating = lead.ratingProposal as "GOOD" | "BAD";
  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      lead.ratingRationale ?? undefined
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { feedbackSubmitted: true, rating },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function dismissClientLsaProposal(
  lsaCustomerId: string,
  leadId: string
): Promise<{ ok: true } | { error: string }> {
  await loadClientOwnedLead(lsaCustomerId, leadId);
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { ratingDismissedAt: new Date() },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}
```

- [ ] **Step 2: Type-check** — Run: `npx tsc --noEmit` → Expected: PASS. (Confirm `humanizeService` isn't already imported in this file; if it is, don't double-import.)

- [ ] **Step 3: Run the LSA suite** — Run: `npx jest src/lib/lsa` → Expected: PASS (no regressions).

- [ ] **Step 4: Commit**

```bash
git add src/actions/lsa-automation.ts
git commit -m "feat(lsa): auto-rate review actions — analyze, list, submit, dismiss

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Background sweep (`tickLsaAutoRate`)

**Files:**
- Modify: `src/lib/lsa/scheduler.ts`
- Modify: `src/lib/scheduler.ts` (register the cron)
- Create: `src/lib/lsa/__tests__/auto-rate-tick.test.ts`

**Interfaces:**
- Consumes: `analyzeLeadsForCustomer` (Task 3); `prisma`.
- Produces: `tickLsaAutoRate(): Promise<{ ran: number; proposed: number }>`.

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/auto-rate-tick.test.ts`:

```ts
import { tickLsaAutoRate } from "@/lib/lsa/scheduler";
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/auto-rate-run", () => ({ analyzeLeadsForCustomer: jest.fn() }));
jest.mock("@/lib/lsa/sync", () => ({
  ...jest.requireActual("@/lib/lsa/sync"),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn() } },
}));

const mockAnalyze = analyzeLeadsForCustomer as jest.Mock;
const mockActive = listActiveLsaCustomerIds as jest.Mock;
const mockFindMany = (prisma as unknown as {
  lsaAutomationConfig: { findMany: jest.Mock };
}).lsaAutomationConfig.findMany;

beforeEach(() => jest.clearAllMocks());

it("analyzes only enabled + active clients with message analysis on", async () => {
  mockFindMany.mockResolvedValue([
    { lsaCustomerId: "active1" },
    { lsaCustomerId: "cancelled2" },
  ]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockAnalyze.mockResolvedValue({ proposed: 3 });

  const r = await tickLsaAutoRate();
  expect(mockAnalyze).toHaveBeenCalledTimes(1);
  expect(mockAnalyze).toHaveBeenCalledWith("active1");
  expect(r).toEqual({ ran: 1, proposed: 3 });
});
```

- [ ] **Step 2: Run test to verify it fails** — Run: `npx jest src/lib/lsa/__tests__/auto-rate-tick.test.ts` → FAIL (`tickLsaAutoRate` missing).

- [ ] **Step 3: Add `tickLsaAutoRate`** — at the top of `src/lib/lsa/scheduler.ts`, add to imports:

```ts
import { analyzeLeadsForCustomer } from "./auto-rate-run";
```

Append at the end of `src/lib/lsa/scheduler.ts`:

```ts
/**
 * Opt-in Auto-Rate sweep: for enabled + active clients with message analysis on,
 * judge eligible leads and store proposals for human review (never sends).
 */
export async function tickLsaAutoRate(): Promise<{ ran: number; proposed: number }> {
  const configs = await prisma.lsaAutomationConfig.findMany({
    where: { autoRateEnabled: true, rateMessageAnalysis: true },
    select: { lsaCustomerId: true },
  });
  if (configs.length === 0) return { ran: 0, proposed: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  let ran = 0;
  let proposed = 0;
  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    try {
      const res = await analyzeLeadsForCustomer(cfg.lsaCustomerId);
      proposed += res.proposed;
      ran += 1;
    } catch (err) {
      console.error(
        `[lsa-autorate] tick failed for ${cfg.lsaCustomerId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { ran, proposed };
}
```

(`listActiveLsaCustomerIds` is already imported in this file from `./sync`; if not, add it.)

- [ ] **Step 4: Run test to verify it passes** — Run: `npx jest src/lib/lsa/__tests__/auto-rate-tick.test.ts` → PASS.

- [ ] **Step 5: Register the cron** — in `src/lib/scheduler.ts`, next to the existing LSA ticks (`tickLsaSync`/`tickLsaReply`/`tickLsaFollowups`), import `tickLsaAutoRate` from `./lsa/scheduler` (extend the existing import) and register:

```ts
  cron.schedule("0 * * * *", () => {
    void tickLsaAutoRate();
  });
```

Match the surrounding registration style (the existing LSA ticks show the exact `cron.schedule(...)` + logging pattern used in this file — mirror it).

- [ ] **Step 6: Type-check + LSA suite** — Run: `npx tsc --noEmit && npx jest src/lib/lsa` → Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/lsa/scheduler.ts src/lib/scheduler.ts src/lib/lsa/__tests__/auto-rate-tick.test.ts
git commit -m "feat(lsa): opt-in hourly auto-rate sweep

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: UI — real Enable toggle + Auto-Rate review dialog

**Files:**
- Modify: `src/components/tools/lsa/LsaAutomationView.tsx`

**Interfaces:**
- Consumes (Task 4): `analyzeClientLsaLeads`, `listClientLsaProposals`, `submitClientLsaRating`, `dismissClientLsaProposal`, `type AutoRateProposal`.

**Verification note:** UI task — verified by `npx tsc --noEmit`, `npm run lint`, and manual browser check in **both light and dark**. No jest.

- [ ] **Step 1: Make the Enable toggle real**

Add `autoRateEnabled` state next to the other Auto-Rate state:

```ts
  const [autoRateEnabled, setAutoRateEnabled] = useState(false);
```

In the `useEffect` load block (inside `if (cfg) { … }`), add:

```ts
        setAutoRateEnabled(cfg.autoRateEnabled ?? false);
```

In `save()`'s `input` object, replace the `// autoRateEnabled intentionally omitted …` comment with:

```ts
      autoRateEnabled,
```

In the Auto-Rate tab, replace the staged "Enable Auto-Rate" block (the amber "not live yet" banner + the disabled Switch with the "Coming soon" badge) with a live control:

```tsx
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Enable Auto-Rate sweep</p>
                <p className="text-[11px] text-muted-foreground">
                  Hourly, the AI proposes ratings for new leads. Review + submit
                  them from the Auto-Rate button. Nothing is sent to Google
                  automatically.
                </p>
              </div>
              <Switch checked={autoRateEnabled} onCheckedChange={setAutoRateEnabled} />
            </div>
```

(Delete the amber banner entirely — the feature is live now.)

- [ ] **Step 2: Add the "Auto-Rate" row button**

In the accounts table, next to the existing "Messages" button for each row, add an "Auto-Rate" button that sets a new `rating` dialog target. Add state near `viewing`:

```ts
  const [ratingFor, setRatingFor] = useState<LsaAccountView | null>(null);
```

Add the button beside the Messages button (mirror its markup) with `onClick={() => setRatingFor(account)}` and a label "Auto-Rate" (use the `Star` icon from lucide — add it to the import).

- [ ] **Step 3: Render the review dialog**

Near the existing `viewing` dialog block, add:

```tsx
      {ratingFor && (
        <AutoRateDialog account={ratingFor} onClose={() => setRatingFor(null)} />
      )}
```

- [ ] **Step 4: Implement `AutoRateDialog`**

Add this component at the bottom of the file:

```tsx
function AutoRateDialog({
  account,
  onClose,
}: {
  account: LsaAccountView;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<AutoRateProposal[]>([]);
  const [pending, startTransition] = useTransition();

  const load = () =>
    startTransition(async () => {
      setRows(await listClientLsaProposals(account.lsaCustomerId));
    });
  useEffect(load, [account.lsaCustomerId]);

  function analyze() {
    startTransition(async () => {
      const res = await analyzeClientLsaLeads(account.lsaCustomerId);
      if ("error" in res) return toast.error(res.error);
      toast.success(`Analyzed — ${res.proposed} new proposal(s)`);
      setRows(await listClientLsaProposals(account.lsaCustomerId));
    });
  }
  function submit(leadId: string) {
    startTransition(async () => {
      const res = await submitClientLsaRating(account.lsaCustomerId, leadId);
      if ("error" in res) return toast.error(res.error);
      toast.success("Submitted to Google");
      setRows((rs) => rs.filter((r) => r.leadId !== leadId));
    });
  }
  function dismiss(leadId: string) {
    startTransition(async () => {
      const res = await dismissClientLsaProposal(account.lsaCustomerId, leadId);
      if ("error" in res) return toast.error(res.error);
      setRows((rs) => rs.filter((r) => r.leadId !== leadId));
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-[min(760px,95vw)] max-h-[88vh] overflow-y-auto gap-0">
        <DialogHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-[16px] tracking-tight truncate">
              Auto-Rate — {account.businessName}
            </DialogTitle>
            <Button size="sm" variant="outline" onClick={analyze} disabled={pending} className="gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              {pending ? "Working…" : "Analyze leads"}
            </Button>
          </div>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-8 text-center">
            No proposals yet. Click “Analyze leads” to have the AI review this
            client’s message leads.
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.leadId} className="analytics-subcard rounded-xl border border-border/60 p-3">
                <div className="flex items-center gap-2 mb-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
                      r.proposal === "BAD"
                        ? "bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-rose-500/25"
                        : "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"
                    }`}
                  >
                    {r.proposal}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {r.reasonCategory} · {r.confidence}% · {r.service ?? "LSA lead"}
                  </span>
                </div>
                {r.preview && (
                  <p className="text-[12px] text-muted-foreground line-clamp-2 mb-1">“{r.preview}”</p>
                )}
                <p className="text-[12.5px] mb-2">{r.rationale}</p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => submit(r.leadId)}
                    disabled={pending}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    Submit to Google
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => dismiss(r.leadId)} disabled={pending}>
                    Dismiss
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
```

Add the new server-action imports to the existing `@/actions/lsa-automation` import block: `analyzeClientLsaLeads`, `listClientLsaProposals`, `submitClientLsaRating`, `dismissClientLsaProposal`, `type AutoRateProposal`. Add `Star` to the lucide import.

- [ ] **Step 5: Type-check + lint** — Run: `npx tsc --noEmit && npm run lint` → Expected: PASS.

- [ ] **Step 6: Manual browser verification (both themes)** — `npm run dev` → `/tools/lsa`: the Auto-Rate tab's Enable toggle is live (no "Coming soon"); each row has an "Auto-Rate" button opening the dialog; "Analyze leads" fills proposals; Submit/Dismiss remove the row. Verify light + dark.

- [ ] **Step 7: Commit**

```bash
git add src/components/tools/lsa/LsaAutomationView.tsx
git commit -m "feat(lsa): auto-rate review dialog + live enable toggle

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage:**
- Judgment engine (categories, sensitivity, confidence, graceful null) → Task 2. ✅
- Proposal persistence columns → Task 1. ✅
- Eligibility rules → Task 2 (`isEligibleForRating`) + Task 3 query. ✅
- Manual analyze + opt-in hourly sweep → Tasks 4 (`analyzeClientLsaLeads`) + 5 (`tickLsaAutoRate`, gated by `autoRateEnabled`). ✅
- Per-client review dialog (Submit/Dismiss/Analyze) → Task 6. ✅
- Submit reuses `provideLeadFeedback`, sets `feedbackSubmitted`/`rating` → Task 4. ✅
- Enable toggle becomes real → Task 6. ✅
- Review-first (no unattended Google write) → only `submitClientLsaRating` calls `provideLeadFeedback`; engine/sweep write proposals only. ✅
- Non-goals (hybrid auto-submit, internal Booked/Archived, portfolio report, call leads) → excluded. ✅

**Placeholder scan:** No TBD/TODO; logic tasks carry full code + tests. Task 5 Step 5 and Task 6 Steps 2/4 reference "mirror the existing pattern" for cron logging and the Messages-button markup — these are deliberate ("follow the established style in this exact file"), with the surrounding anchors named, not vague placeholders.

**Type consistency:** `LeadJudgment`/`RatingReasonCategory` defined in Task 2, consumed in Task 3. `analyzeLeadsForCustomer(lsaCustomerId, opts?)` signature matches across Tasks 3, 4, 5. `AutoRateProposal` fields defined in Task 4 and consumed verbatim in Task 6. `ratingProposal`/`ratingReasonCategory`/`ratingRationale`/`ratingConfidence`/`ratingProposedAt`/`ratingDismissedAt` names match across Tasks 1, 3, 4. Submit uses `"GOOD" | "BAD"` consistent with `provideLeadFeedback`'s existing signature.
