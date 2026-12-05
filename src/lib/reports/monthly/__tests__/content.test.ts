import { cleanEdits, parseContent, type ReportContentV1 } from "../content";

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
  goals: { goal: "More calls", strategy: null, roadmap: { d90: null, m3to6: null, m7to9: null, m12: null }, progress: {} as never, startedOn: "2026-01-01" },
};

describe("monthly report content", () => {
  it("cleanEdits keeps numbers and goals from current", () => {
    const out = cleanEdits(
      {
        headline: [{ key: "calls", value: 999, prev: 1, label: "Hacked", shown: false }],
        goals: { goal: "x" },
        work: [{ kind: "BLOG_POST", title: "Changed", url: "https://evil.test", doneOn: "2020-01-01", hidden: true }],
      },
      current,
    );
    expect(out.headline[0]).toEqual({ key: "calls", label: "Calls", value: 12, prev: 8, shown: false });
    expect(out.headline[1].shown).toBe(true);
    expect(out.goals).toEqual(current.goals);
    expect(out.work[0]).toEqual({ ...current.work[0], hidden: true });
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

  it("parseContent rejects v:2", () => {
    expect(() => parseContent({ ...current, v: 2 })).toThrow();
    expect(parseContent(current).verdict).toBe("Good month");
  });
});
