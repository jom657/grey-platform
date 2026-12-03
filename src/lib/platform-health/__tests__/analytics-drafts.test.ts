/**
 * @jest-environment node
 */
// Stale analytics collapse (operator console Task 4 ruling): while analytics
// fetching isn't running, every stale source is one platform-level draft.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

import { analyticsDrafts, type AnalyticsInput } from "../collect";

const NOW = new Date("2026-12-03T12:00:00.000Z");

function input(fetchRunning: boolean | undefined, n: number): AnalyticsInput {
  const sources = Array.from({ length: n }, (_, i) => ({
    sourceId: i + 1,
    kind: "GOOGLE_GSC" as const,
    timeZone: null,
    active: true,
    agency: { kind: "AGENCY", features: [] },
    agencyId: i % 2 ? "agB" : "agA",
    clientAccountId: `c${i + 1}`,
    clientName: `Client ${i + 1}`,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  }));
  return {
    sources,
    expected: new Map(sources.map((s) => [s.sourceId, "2026-12-02"])),
    watermarks: new Map(
      sources.map((s) => [s.sourceId, { loadedThrough: "2026-11-20", backfilledFrom: null, lastError: null, lastAttemptAt: null }]),
    ),
    failingSince: new Map(),
    coverage: { clients: new Set(), agencyServices: new Set(), greyDown: false },
    now: NOW,
    ...(fetchRunning === undefined ? {} : { fetchRunning }),
  };
}

describe("analyticsDrafts stale collapse", () => {
  it("with fetch off, 5 stale sources become one platform draft", () => {
    const stale = analyticsDrafts(input(false, 5)).filter((d) => d.kind === "ANALYTICS_STALE");
    expect(stale).toHaveLength(1);
    expect(stale[0]).toMatchObject({
      subjectKey: "stale:fetch-off",
      agencyId: null,
      clientAccountId: null,
      message: "Analytics fetch is off: no new data loads until it's turned on",
    });
  });

  it("with fetch on, each stale source keeps its own draft", () => {
    const stale = analyticsDrafts(input(true, 5)).filter((d) => d.kind === "ANALYTICS_STALE");
    expect(stale).toHaveLength(5);
    expect(new Set(stale.map((d) => d.subjectKey)).size).toBe(5);
  });

  it("defaults to fetch running", () => {
    expect(analyticsDrafts(input(undefined, 3)).filter((d) => d.kind === "ANALYTICS_STALE")).toHaveLength(3);
  });

  it("no stale sources means no collapsed draft", () => {
    expect(analyticsDrafts(input(false, 0))).toHaveLength(0);
  });
});
