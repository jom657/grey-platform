import { buildAiVisibilityView, STAFF_ERROR, type RunRow } from "@/lib/ai-visibility/view";
import type { AiVisibilityResults } from "@/lib/ai-visibility/types";

const now = new Date("2026-12-11T12:00:00Z");

const results: AiVisibilityResults = {
  v: 1,
  brand: { names: ["acme roofing"], domain: "acme.com" },
  questions: [
    {
      text: "What's the best roof repair company in Austin, TX?",
      service: "Roof repair",
      city: "Austin, TX",
      cells: [
        { engine: "chatgpt", status: "ok", found: true, how: "name", snippet: "Call Acme Roofing.", named: ["Bolt Roofing"], sources: ["yelp.com"] },
        { engine: "gemini", status: "error", found: false, how: null, snippet: null, named: [], sources: [] },
        { engine: "ai_mode", status: "ok", found: false, how: null, snippet: null, named: ["Bolt Roofing", "Top Roof"], sources: ["yelp.com", "bbb.org"] },
      ],
    },
  ],
  engines: [
    { engine: "chatgpt", answers: 1, found: 1 },
    { engine: "gemini", answers: 0, found: 0 },
    { engine: "ai_mode", answers: 1, found: 0 },
  ],
};

const run = (over: Partial<RunRow>): RunRow => ({
  id: "r", status: "DONE", trigger: "SCHEDULED", startedAt: new Date("2026-12-01T09:45:00Z"),
  answers: 2, found: 1, score: 0.5, results, costUsd: 0.024, error: null, ...over,
});

const runs: RunRow[] = [
  run({ id: "dec" }),
  run({ id: "nov-late", startedAt: new Date("2026-11-20T09:00:00Z"), score: 0.3 }),
  run({ id: "nov-early", startedAt: new Date("2026-11-02T09:00:00Z"), score: 0.1 }),
  run({ id: "oct", startedAt: new Date("2026-10-02T09:00:00Z"), score: 0.2 }),
  run({ id: "failed", status: "FAILED", startedAt: new Date("2026-12-10T09:45:00Z"), score: null, results: null, error: "DataForSEO 40100: auth" }),
];

it("trend keeps the newest check per month, oldest first; prevScore is from an earlier month", () => {
  const v = buildAiVisibilityView(runs, "team", { now });
  expect(v.state).toBe("ok");
  expect(v.trend).toEqual([
    { month: "2026-10", score: 0.2 },
    { month: "2026-11", score: 0.3 },
    { month: "2026-12", score: 0.5 },
  ]);
  expect(v.prevScore).toBe(0.3);
  expect(v.latest?.engines.map((e) => e.label)).toEqual(["ChatGPT", "Gemini", "Google AI Mode"]);
});

it("team sees the raw error and cost; staff a neutral error and no cost", () => {
  const team = buildAiVisibilityView(runs, "team", { now });
  expect(team.error).toBe("DataForSEO 40100: auth");
  expect(team.costUsd).toBe(0.024);
  expect(team.latest?.named).toEqual([{ name: "Bolt Roofing", count: 2 }, { name: "Top Roof", count: 1 }]);
  expect(team.latest?.sources).toEqual([{ domain: "yelp.com", count: 2 }, { domain: "bbb.org", count: 1 }]);
  const staff = buildAiVisibilityView(runs, "staff", { now });
  expect(staff.error).toBe(STAFF_ERROR);
  expect(staff).not.toHaveProperty("costUsd");
  expect(JSON.stringify(staff)).not.toMatch(/dataforseo|gpt-4|gemini-2|claude|40100/i);
});

it("clients get no snippets, other businesses, sites, error, schedule or cost", () => {
  const v = buildAiVisibilityView(runs, "client", { now });
  expect(v.error).toBeNull();
  expect(v.running).toBe(false);
  expect(v.nextCheck).toBeNull();
  expect(v.refreshAfter).toBeNull();
  expect(v).not.toHaveProperty("costUsd");
  expect(v.latest).not.toHaveProperty("named");
  expect(v.latest).not.toHaveProperty("sources");
  expect(v.latest?.questions[0].cells[0]).not.toHaveProperty("snippet");
  const json = JSON.stringify(v);
  expect(json).not.toMatch(/dataforseo|gpt-4|gemini-2|claude|bolt roofing|yelp|Call Acme/i);
});

it("no DONE check: the given state, with staff schedule", () => {
  const v = buildAiVisibilityView([], "staff", { now, state: "none" });
  expect(v.state).toBe("none");
  expect(v.latest).toBeNull();
  expect(v.nextCheck).toBe(now.toISOString());
  const r = buildAiVisibilityView([run({ status: "RUNNING", startedAt: new Date(now.getTime() - 60_000), score: null, results: null })], "staff", { now });
  expect(r.running).toBe(true);
});
