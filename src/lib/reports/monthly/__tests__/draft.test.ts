// draftMonthlyReport with the snapshot, store and sidecar mocked.
import type { ReportContentV1 } from "../content";

const mockSidecar = jest.fn();
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: (o: unknown) => mockSidecar(o) }));

const snap = {
  headline: [{ key: "calls", label: "Calls", value: 9, prev: 5, shown: true }],
  improvedCandidates: ["Calls went up from 5 to 9", "b", "c", "d", "e", "f"],
  work: [
    { kind: "BLOG_POST", title: "Post A", url: null, doneOn: "2026-11-03", hidden: false },
    { kind: "SEO_FIX", title: "Fix B", url: null, doneOn: "2026-11-04", hidden: false },
  ],
  comingUp: "Next we add pages.",
  notesSeed: "A note from the team",
  goals: null,
  clientName: "Smith Plumbing",
  brandName: "Acme Agency",
};
const mockSnapshot = jest.fn(async (...a: unknown[]) => { void a; return snap; });
jest.mock("../snapshot", () => ({ validPeriod: jest.requireActual("../snapshot").validPeriod, buildSnapshot: (...a: unknown[]) => (mockSnapshot as (...x: unknown[]) => unknown)(...a) }));

let stored: { id: string; status: "DRAFT" | "PUBLISHED"; periodStart: string; periodEnd: string; content: ReportContentV1 } | null = null;
const mockCreate = jest.fn();
const mockSet = jest.fn();
jest.mock("../store", () => ({
  getMonthlyReport: async () => stored,
  createDraft: (...a: unknown[]) => mockCreate(...a),
  setDraftAi: (...a: unknown[]) => mockSet(...a),
}));

import { buildPrompt, draftMonthlyReport, parseAiText } from "../draft";

const good = { verdict: "More people called you.", summary: "We had a good month.", improved: ["Calls up"], comingUp: "More pages." };

beforeEach(() => {
  stored = null;
  mockSidecar.mockReset();
  mockCreate.mockReset().mockImplementation(async () => ({ id: "r1" }));
  mockSet.mockReset().mockResolvedValue({});
});

describe("parseAiText", () => {
  it("accepts valid JSON wrapped in prose", () => {
    expect(parseAiText(`Here you go:\n${JSON.stringify(good)}\nThanks`)).toEqual(good);
  });
  it("rejects invalid JSON, a URL, and the word Magnet", () => {
    expect("error" in parseAiText("not json")).toBe(true);
    expect("error" in parseAiText("{bad json}")).toBe(true);
    expect("error" in parseAiText(JSON.stringify({ ...good, summary: "See https://x.test" }))).toBe(true);
    expect("error" in parseAiText(JSON.stringify({ ...good, verdict: "Magnet did well" }))).toBe(true);
  });
});

describe("parseAiText blocked words", () => {
  it("is whole-word: magnetic passes, Magnet fails", () => {
    expect("error" in parseAiText(JSON.stringify({ ...good, summary: "A magnetic personality." }))).toBe(false);
    expect("error" in parseAiText(JSON.stringify({ ...good, summary: "MAGNET did it." }))).toBe(true);
  });
  it("allows a blocked word that is in the client's own business name", () => {
    const t = JSON.stringify({ ...good, verdict: "Magnet Plumbing got more calls." });
    expect("error" in parseAiText(t, "Magnet Plumbing")).toBe(false);
    expect("error" in parseAiText(t, "Smith Plumbing")).toBe(true);
    expect("error" in parseAiText(JSON.stringify({ ...good, summary: "Semrush" }), "Magnet Plumbing")).toBe(true);
  });
});

describe("draftMonthlyReport", () => {
  it("uses template text and sets aiError when the sidecar throws", async () => {
    mockSidecar.mockRejectedValue(new Error("Claude Code sidecar not configured"));
    const r = await draftMonthlyReport("A", "c1", "2026-11");
    expect(r.aiError).toBe("The AI draft wasn't available");
    const [, , , period, content, meta] = mockCreate.mock.calls[0];
    expect(period).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(content.verdict).toBe("4 more people called you in November.");
    expect(content.summary).toBe("");
    expect(content.improved).toHaveLength(5);
    expect(content.comingUp).toBe("Next we add pages.");
    expect(content.note).toBe("A note from the team");
    expect(content.headline[0].shown).toBe(true);
    expect(meta.aiError).toBeTruthy();
    expect(meta.aiDraftedAt).toBeNull();
  });

  it("uses clipped AI text when the sidecar returns too-long text", async () => {
    mockSidecar.mockResolvedValue(JSON.stringify({ ...good, verdict: "x".repeat(400), summary: "y".repeat(2000) }));
    const r = await draftMonthlyReport("A", "c1", "2026-11");
    expect(r.aiError).toBeNull();
    const content = mockCreate.mock.calls[0][4];
    expect(content.verdict.length).toBeLessThanOrEqual(140);
    expect(content.summary.length).toBeLessThanOrEqual(600);
    expect(content.note).toBe("A note from the team");
  });

  it("falls back to the template when the answer names a vendor", async () => {
    mockSidecar.mockResolvedValue(JSON.stringify({ ...good, summary: "SEMrush says so" }));
    const r = await draftMonthlyReport("A", "c1", "2026-11");
    expect(r.aiError).toBe("The AI draft used words we can't send");
    expect(mockCreate.mock.calls[0][4].summary).toBe("");
  });

  it("redraft keeps hidden work and added manual lines", async () => {
    mockSidecar.mockResolvedValue(JSON.stringify(good));
    stored = {
      id: "r9",
      status: "DRAFT",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      content: {
        v: 1,
        headline: [{ key: "calls", label: "Calls", value: 1, prev: null, shown: false }],
        verdict: "old",
        summary: "old",
        improved: [],
        work: [
          { kind: "BLOG_POST", title: "Post A", url: null, doneOn: "2026-11-03", hidden: true },
          { kind: "MANUAL", title: "Phone call", url: null, doneOn: "2026-11-10", hidden: false },
        ],
        comingUp: "",
        note: "edited note",
        goals: null,
      },
    };
    const r = await draftMonthlyReport("A", "c1", "2026-11");
    expect(r.id).toBe("r9");
    expect(mockCreate).not.toHaveBeenCalled();
    const content = mockSet.mock.calls[0][2] as ReportContentV1;
    expect(content.work.find((w) => w.title === "Post A")?.hidden).toBe(true);
    expect(content.work.find((w) => w.title === "Fix B")?.hidden).toBe(false);
    expect(content.work.some((w) => w.kind === "MANUAL" && w.title === "Phone call")).toBe(true);
    expect(content.headline[0].shown).toBe(false);
    expect(content.verdict).toBe(good.verdict);
    expect(content.note).toBe("edited note");
  });

  const draftRow = (): NonNullable<typeof stored> => ({
    id: "r9",
    status: "DRAFT",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    content: { v: 1, headline: [], verdict: "old verdict", summary: "old summary", improved: ["old line"], work: [], comingUp: "old plan", note: "n", goals: null },
  });

  it("redraft with a failing AI keeps the existing text and sets only aiError", async () => {
    mockSidecar.mockRejectedValue(new Error("secret-token down"));
    stored = draftRow();
    const r = await draftMonthlyReport("A", "c1", "2026-11");
    expect(r.aiError).toBe("The AI draft wasn't available");
    const content = mockSet.mock.calls[0][2] as ReportContentV1;
    expect(content.verdict).toBe("old verdict");
    expect(content.summary).toBe("old summary");
    expect(content.improved).toEqual(["old line"]);
    expect(content.comingUp).toBe("old plan");
    expect(content.work).toHaveLength(2);
    expect(mockSet.mock.calls[0][3].aiError).toBe("The AI draft wasn't available");
  });

  it("redraft with a new period persists it and validates it", async () => {
    mockSidecar.mockResolvedValue(JSON.stringify(good));
    stored = draftRow();
    const now = new Date("2026-12-06T10:00:00Z");
    const period = { start: "2026-11-10", end: "2026-12-05" };
    await draftMonthlyReport("A", "c1", "2026-12", { period, now });
    expect(mockSnapshot.mock.calls.at(-1)?.[2]).toEqual(period);
    expect(mockSet.mock.calls[0][4]).toEqual(period);
    await expect(draftMonthlyReport("A", "c1", "2026-12", { period: { start: "2026-09-01", end: "2026-12-05" }, now })).rejects.toThrow();
  });

  it("redraft of a published report throws Unpublish first", async () => {
    stored = { id: "r9", status: "PUBLISHED", periodStart: "2026-11-01", periodEnd: "2026-11-30", content: {} as ReportContentV1 };
    await expect(draftMonthlyReport("A", "c1", "2026-11")).rejects.toThrow("Unpublish first");
    expect(mockSidecar).not.toHaveBeenCalled();
  });
});

describe("buildPrompt", () => {
  it("contains no agency-internal ids and names the business", () => {
    const p = buildPrompt(snap as never, { start: "2026-11-01", end: "2026-11-30" });
    expect(p).toContain("Smith Plumbing");
    expect(p).not.toContain("Acme Agency");
    expect(p).not.toMatch(/\bc1\b|agencyId|clientAccountId|cmk/i);
    expect(p).toContain("Post A");
    expect(p).toContain('"verdict"');
  });
});
