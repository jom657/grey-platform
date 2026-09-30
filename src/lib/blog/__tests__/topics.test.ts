jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: jest.fn(() => true) }));

import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { isCovered, serviceCityIdeas, suggestTopics } from "@/lib/blog/topics";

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
  (magnetQuery as jest.Mock).mockResolvedValue([
    { query: "ac repair tampa", impressions: 900, position: 6.2 },
    { query: "emergency ac repair", impressions: 500, position: 8 },
    { query: "heat pump cost", impressions: 400, position: 11 },
    { query: "duct cleaning near me", impressions: 300, position: 14 },
  ]);
  const out = await suggestTopics({ magnetClientId: 7, services: ["AC Repair"], areas: ["Tampa, FL"], covered: ["ac repair tampa"] });
  expect(out.map((s) => s.keyword)).toEqual(["emergency ac repair", "heat pump cost", "duct cleaning near me"]);
  expect(out[0]).toEqual({ keyword: "emergency ac repair", impressions: 500, position: 8, source: "GSC" });
});

it("suggestTopics falls back to service × city without GSC", async () => {
  (isMagnetConfigured as jest.Mock).mockReturnValue(false);
  const out = await suggestTopics({ magnetClientId: null, services: ["AC Repair"], areas: ["Tampa, FL"], covered: [] });
  expect(out).toEqual([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
});
