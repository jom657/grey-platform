jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ gscQuery: jest.fn() }));

import { gscQuery } from "@/lib/seo-autopilot/gsc-store";
import { fetchStrikingQueries, fetchAreaQueries, fetchQueryPositions, suggestTopics } from "@/lib/blog/topics";

const q = gscQuery as jest.Mock;
const scope = { agencyKey: 3, clientKey: 7, sourceIds: [3, 4] };

beforeEach(() => q.mockReset());

describe.each([
  ["fetchStrikingQueries", () => fetchStrikingQueries(scope)],
  ["fetchAreaQueries", () => fetchAreaQueries(scope, ["Tampa"])],
  ["fetchQueryPositions", () => fetchQueryPositions(scope, ["ac repair"])],
])("%s", (_name, run) => {
  it("reads the store view scoped by client_key and weights position", async () => {
    q.mockResolvedValueOnce([]);
    await run();
    const [passed, sql] = q.mock.calls[0];
    expect(passed).toBe(scope);
    expect(sql).toContain("analytics_api.gsc_query_page_day");
    expect(sql).toContain("client_key = $1");
    expect(sql).toContain("source_id = ANY($2::int[])");
    expect(sql).toContain("SUM(position_x_impr)");
    expect(sql).not.toMatch(/google_search_console|id_client|position \* impressions/);
  });
});

describe("suggestTopics", () => {
  it("with no scope returns service x city ideas only and never queries", async () => {
    const out = await suggestTopics({ gsc: null, services: ["AC Repair"], areas: ["Tampa, FL"], covered: [] });
    expect(out).toEqual([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
    expect(q).not.toHaveBeenCalled();
  });

  it("with a scope puts striking-distance queries first", async () => {
    q.mockResolvedValueOnce([
      { query: "emergency ac repair", impressions: 500, position: 8 },
      { query: "heat pump cost", impressions: 400, position: 11 },
      { query: "duct cleaning near me", impressions: 300, position: 14 },
    ]);
    const out = await suggestTopics({ gsc: scope, services: ["AC Repair"], areas: ["Tampa, FL"], covered: [] });
    expect(out.map((s) => s.source)).toEqual(["GSC", "GSC", "GSC"]);
    expect(out[0].keyword).toBe("emergency ac repair");
  });
});
