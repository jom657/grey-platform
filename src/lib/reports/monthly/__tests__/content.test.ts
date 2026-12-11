import { cleanEdits, parseContent, refreshContent, type ReportContentV1 } from "../content";

const current: ReportContentV1 = {
  v: 1,
  headline: [
    { key: "calls", label: "Calls", value: 12, prev: 8, shown: true },
    { key: "leads", label: "Leads", value: 5, prev: null, shown: true },
  ],
  verdict: "Good month",
  summary: "",
  improved: [],
  work: [{ kind: "BLOG_POST", title: "A post", url: "https://x.test/p", doneOn: "2026-11-03", hidden: false }],
  comingUp: "",
  note: "",
  goals: { goal: "More calls", strategy: null, roadmap: { d90: null, m3to6: null, m7to9: null, m12: null }, progress: { phase: 1, month: 4, monthOfPhase: 1, fill: 0.1 }, startedOn: "2026-01-01" },
};

describe("monthly report content", () => {
  it("cleanEdits keeps numbers and goals from current", () => {
    const out = cleanEdits(
      {
        headline: [{ key: "calls", value: 999, prev: 1, label: "Hacked", shown: false }],
        goals: { goal: "x" },
        work: [{ kind: "BLOG_POST", title: "A post", url: "https://x.test/p", doneOn: "2026-11-03", hidden: true }, { kind: "BLOG_POST", title: "Changed", url: "https://evil.test", doneOn: "2020-01-01", hidden: true }],
      },
      current,
    );
    expect(out.headline[0]).toEqual({ key: "calls", label: "Calls", value: 12, prev: 8, shown: false });
    expect(out.headline[1].shown).toBe(true);
    expect(out.goals).toEqual(current.goals);
    expect(out.work).toEqual([{ ...current.work[0], hidden: true }]);
  });

  it("cleanEdits clips verdict to 140 and drops a 6th improved line", () => {
    const out = cleanEdits({ verdict: "v".repeat(300), improved: ["a", "b", "c", "d", "e", "f"] }, current);
    expect(out.verdict).toHaveLength(140);
    expect(out.improved).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("cleanEdits rejects a javascript: url", () => {
    expect(() =>
      cleanEdits({ work: [...current.work, { kind: "MANUAL", title: "x", url: "javascript:alert(1)", doneOn: "2026-11-05", hidden: false }] }, current),
    ).toThrow();
  });

  it("cleanEdits adds MANUAL lines", () => {
    const out = cleanEdits({ work: [...current.work, { kind: "MANUAL", title: "  Called client ", url: " https://x.test ", doneOn: "2026-11-05", hidden: false }] }, current);
    expect(out.work).toHaveLength(2);
    expect(out.work[1]).toEqual({ kind: "MANUAL", title: "Called client", url: "https://x.test", doneOn: "2026-11-05", hidden: false });
  });

  describe("automatic work matching", () => {
    const two: ReportContentV1 = {
      ...current,
      work: [
        { kind: "BLOG_POST", title: "A", url: null, doneOn: "2026-11-03", hidden: false },
        { kind: "MANUAL", title: "M", url: null, doneOn: "2026-11-04", hidden: false },
        { kind: "SEO_FIX", title: "B", url: null, doneOn: "2026-11-05", hidden: true },
      ],
    };
    it("hides one line while MANUAL lines are interleaved", () => {
      const out = cleanEdits({ work: [two.work[1], { ...two.work[2] }, { ...two.work[0], hidden: true }] }, two);
      expect(out.work.filter((w) => w.kind !== "MANUAL").map((w) => [w.title, w.hidden])).toEqual([["A", true], ["B", true]]);
      expect(out.work.filter((w) => w.kind === "MANUAL")).toHaveLength(1);
    });
    it("keeps the stored flag when an automatic line is missing from the input", () => {
      const out = cleanEdits({ work: [{ ...two.work[0], hidden: true }] }, two);
      expect(out.work.find((w) => w.title === "B")?.hidden).toBe(true);
      expect(out.work.find((w) => w.title === "A")?.hidden).toBe(true);
      expect(out.work.some((w) => w.kind === "MANUAL")).toBe(false);
    });
    it("handles reordered input and ignores invented automatic lines", () => {
      const out = cleanEdits(
        { work: [{ ...two.work[2], hidden: false }, { ...two.work[0], hidden: true }, { kind: "BLOG_POST", title: "Fake", url: null, doneOn: "2026-11-09", hidden: false }] },
        two,
      );
      expect(out.work.map((w) => [w.title, w.hidden])).toEqual([["A", true], ["B", false], ["M", false]].filter((x) => x[0] !== "M"));
      expect(out.work.some((w) => w.title === "Fake")).toBe(false);
    });
  });

  it("parseContent rejects v:2", () => {
    expect(() => parseContent({ ...current, v: 2 })).toThrow();
    expect(parseContent(current).verdict).toBe("Good month");
  });
});

describe("questions in report content", () => {
  const questions = {
    customers: { leads: { value: 19, prev: 14, lastYear: null }, byChannel: [{ channel: "lsa" as const, n: 6 }], calls: null, latest: [{ name: "Sam W.", at: "2026-11-28T14:14:00.000Z" }] },
    value: { byChannel: [{ channel: "lsa" as const, costPerLead: 38, prev: 45 }] },
    found: null,
  };

  it("accepts older content without questions, and content with them", () => {
    expect(parseContent(current).questions).toBeUndefined();
    expect(parseContent({ ...current, questions }).questions).toEqual(questions);
    expect(parseContent({ ...current, questions: null }).questions).toBeNull();
  });

  it("refuses long names and more than 8 latest rows", () => {
    const long = { ...questions, customers: { ...questions.customers, latest: [{ name: "x".repeat(41), at: "2026-11-28T14:14:00.000Z" }] } };
    expect(() => parseContent({ ...current, questions: long })).toThrow();
    const many = { ...questions, customers: { ...questions.customers, latest: Array.from({ length: 9 }, () => questions.customers.latest[0]) } };
    expect(() => parseContent({ ...current, questions: many })).toThrow();
  });

  it("refreshContent takes the new questions", () => {
    const out = refreshContent({ ...current, questions: null }, { headline: current.headline, work: current.work, goals: current.goals, questions });
    expect(out.questions).toEqual(questions);
  });
});

describe("AI visibility in the report content", () => {
  const ai = {
    found: 3, answers: 10, prevScore: null, shown: true, checkedOn: "2026-11-02",
    engines: [{ engine: "chatgpt" as const, found: 3, answers: 10 }], foundFor: ["What's the best roof repair company in Austin, TX?"],
  };
  const withAi: ReportContentV1 = { ...current, aiVisibility: ai };

  it("round-trips through the schema; older content without it still parses", () => {
    expect(parseContent(JSON.parse(JSON.stringify(withAi))).aiVisibility).toEqual(ai);
    expect(parseContent(JSON.parse(JSON.stringify(current))).aiVisibility).toBeUndefined();
    expect(() => parseContent({ ...withAi, aiVisibility: { ...ai, engines: [{ engine: "bing", found: 1, answers: 1 }] } })).toThrow();
  });

  it("cleanEdits changes only `shown`, never the numbers", () => {
    const out = cleanEdits({ aiVisibility: { shown: false, found: 10, answers: 10 } }, withAi);
    expect(out.aiVisibility).toEqual({ ...ai, shown: false });
    expect(cleanEdits({ aiVisibility: { shown: false } }, current).aiVisibility).toBeUndefined();
  });

  it("refreshContent takes the new numbers and keeps a hidden block hidden", () => {
    const fresh = { ...ai, found: 5 };
    const hidden = { ...withAi, aiVisibility: { ...ai, shown: false } };
    const out = refreshContent(hidden, { headline: current.headline, work: current.work, goals: current.goals, aiVisibility: fresh });
    expect(out.aiVisibility).toEqual({ ...fresh, shown: false });
    expect(refreshContent(withAi, { headline: current.headline, work: current.work, goals: current.goals }).aiVisibility).toBeNull();
  });
});
