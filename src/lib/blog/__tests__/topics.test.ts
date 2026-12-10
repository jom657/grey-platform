jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ gscQuery: jest.fn() }));

import { gscQuery } from "@/lib/seo-autopilot/gsc-store";
import { isCovered, serviceCityIdeas, suggestTopics, fetchQueryPositions } from "@/lib/blog/topics";

const scope = { agencyKey: 3, clientKey: 7, sourceIds: [3] };

it("returns 90-day GSC average positions for exact queries", async () => {
  (gscQuery as jest.Mock).mockResolvedValueOnce([{ query: "roof leak mesa", position: "7.46" }]);
  const m = await fetchQueryPositions(scope, ["Roof Leak Mesa", "other"]);
  expect(m.get("roof leak mesa")).toBe(7.5);
  expect(m.has("other")).toBe(false);
  expect((gscQuery as jest.Mock).mock.calls.at(-1)[2]).toEqual([["roof leak mesa", "other"]]);
});

it("isCovered matches when every significant keyword word is in one covered string", () => {
  const covered = ["AC Repair in Tampa: 5 Signs", "spring-furnace-tune-up"];
  expect(isCovered("ac repair tampa", covered)).toBe(true);
  expect(isCovered("furnace tune up", covered)).toBe(true);
  expect(isCovered("water heater tampa", covered)).toBe(false);
});

it("serviceCityIdeas crosses services × areas and skips covered", () => {
  const out = serviceCityIdeas(["AC Repair", "Duct Cleaning"], ["Tampa, FL", "Brandon, FL"], ["ac repair tampa"], 3);
  expect(out.map((s) => s.keyword)).toEqual(["ac repair brandon", "duct cleaning tampa", "duct cleaning brandon"]);
  expect(out[0].source).toBe("SERVICE_CITY");
});

it("suggestTopics prefers uncovered GSC queries", async () => {
  (gscQuery as jest.Mock).mockResolvedValue([
    { query: "ac repair tampa", impressions: 900, position: 6.2 },
    { query: "emergency ac repair", impressions: 500, position: 8 },
    { query: "heat pump cost", impressions: 400, position: 11 },
    { query: "duct cleaning near me", impressions: 300, position: 14 },
  ]);
  const out = await suggestTopics({ gsc: scope, services: ["AC Repair"], areas: ["Tampa, FL"], covered: ["ac repair tampa"] });
  expect(out.map((s) => s.keyword)).toEqual(["emergency ac repair", "heat pump cost", "duct cleaning near me"]);
  expect(out[0]).toEqual({ keyword: "emergency ac repair", impressions: 500, position: 8, source: "GSC" });
});

it("suggestTopics falls back to service × city without GSC", async () => {
  const out = await suggestTopics({ gsc: null, services: ["AC Repair"], areas: ["Tampa, FL"], covered: [] });
  expect(out).toEqual([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
});
