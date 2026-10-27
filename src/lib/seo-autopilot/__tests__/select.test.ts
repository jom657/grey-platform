import { selectCandidates, isSuppressed, type Candidate, type ExistingFix } from "@/lib/seo-autopilot/select";

const now = new Date("2026-10-27T00:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

const cand = (type: Candidate["type"], pageUrl: string, expectedGain: number): Candidate => ({
  key: `${type}:${pageUrl}`,
  type,
  pageUrl,
  pageUrlRaw: pageUrl,
  query: null,
  expectedGain,
  gainLabel: null,
  evidence: {},
  current: {},
  plugin: null,
  pageKind: "other",
});
const fix = (type: ExistingFix["type"], pageUrl: string, status: ExistingFix["status"], at: Date): ExistingFix => ({
  type,
  pageUrl,
  status,
  doneAt: status === "DONE" ? at : null,
  updatedAt: at,
});

test("caps at N by expected gain", () => {
  const all = Array.from({ length: 8 }, (_, i) => cand("TITLE_META", `https://a.com/p${i}`, i * 10));
  const out = selectCandidates(all, [], { cap: 5, now });
  expect(out).toHaveLength(5);
  expect(out[0].expectedGain).toBe(70);
});

test("an open fix on the same page + type blocks it; another type on that page is kept", () => {
  const out = selectCandidates(
    [cand("TITLE_META", "https://a.com/a", 50), cand("SCHEMA", "https://a.com/a", 5)],
    [fix("TITLE_META", "https://a.com/a", "OPEN", daysAgo(1))],
    { cap: 5, now }
  );
  expect(out.map((c) => c.type)).toEqual(["SCHEMA"]);
});

test("60-day cooldown after done", () => {
  const c = [cand("TITLE_META", "https://a.com/a", 50)];
  expect(selectCandidates(c, [fix("TITLE_META", "https://a.com/a", "DONE", daysAgo(59))], { cap: 5, now })).toEqual([]);
  expect(selectCandidates(c, [fix("TITLE_META", "https://a.com/a", "DONE", daysAgo(61))], { cap: 5, now })).toHaveLength(1);
});

test("90-day suppression after skip", () => {
  const c = [cand("REFRESH", "https://a.com/a", 50)];
  expect(selectCandidates(c, [fix("REFRESH", "https://a.com/a", "SKIPPED", daysAgo(89))], { cap: 5, now })).toEqual([]);
  expect(selectCandidates(c, [fix("REFRESH", "https://a.com/a", "SKIPPED", daysAgo(91))], { cap: 5, now })).toHaveLength(1);
});

test("URL variants are one page", () => {
  const c = [cand("TITLE_META", "http://www.a.com/a/", 50)];
  expect(selectCandidates(c, [fix("TITLE_META", "https://a.com/a", "OPEN", daysAgo(1))], { cap: 5, now })).toEqual([]);
});

test("duplicate candidates keep the higher gain once", () => {
  const out = selectCandidates([cand("SCHEMA", "https://a.com/", 3), cand("SCHEMA", "https://a.com/", 9)], [], { cap: 5, now });
  expect(out).toHaveLength(1);
  expect(out[0].expectedGain).toBe(9);
});

test("isSuppressed matches selectCandidates' rules", () => {
  const existing = [fix("SCHEMA", "https://a.com/x", "DONE", daysAgo(10))];
  expect(isSuppressed(existing, "SCHEMA", "https://a.com/x/", now)).toBe(true);
  expect(isSuppressed(existing, "TITLE_META", "https://a.com/x", now)).toBe(false);
});
