/**
 * @jest-environment node
 */
// readClientHighlights: the one-client Before vs after and Keyword rankings cards on /analytics,
// from stored data only (Search Console history + weekly query positions).
const NOW = new Date("2026-12-05T10:00:00Z");

jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));
const readGscDailyClicks = jest.fn();
const readSearchAndProfile = jest.fn();
const readWeeklyQueryPositions = jest.fn();
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readGscDailyClicks: (...a: unknown[]) => readGscDailyClicks(...a),
  readSearchAndProfile: (...a: unknown[]) => readSearchAndProfile(...a),
  readWeeklyQueryPositions: (...a: unknown[]) => readWeeklyQueryPositions(...a),
  withStore: async (_s: unknown, fn: (q: unknown) => unknown) => fn({}),
}));

import { readClientHighlights } from "@/lib/reports/highlights";
import type { StoreClient } from "@/lib/analytics-store/read";

const source = (kind: string) => ({ kind, sourceId: 1, externalId: "x", label: null }) as unknown as StoreClient["sources"][number];
const client = (kinds: string[] = ["GOOGLE_GSC"]): StoreClient => ({
  id: "c1",
  clientKey: 7,
  agencyId: "A",
  agencyKey: 1,
  businessName: "Summit Roofing",
  website: null,
  status: "ACTIVE",
  lsaCustomerIds: [],
  sources: kinds.map(source),
});
const ACCESS = { kind: "tenant", agencyKey: 1 } as const;

function daysOf(month: string, perDay: number) {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => ({ date: `${month}-${String(i + 1).padStart(2, "0")}`, clicks: perDay, impressions: perDay * 10, ctr: 0.1, position: 5 }));
}

beforeEach(() => {
  jest.clearAllMocks();
  readWeeklyQueryPositions.mockResolvedValue({ tracked: ["roof repair"], rows: [0, 1, 2, 3].map((week) => ({ week, query: "roof repair", impressions: 100, posx: 300 })) });
});

it("before/after runs from the first full month to the last full month", async () => {
  readGscDailyClicks.mockResolvedValue([...daysOf("2026-06", 10), ...daysOf("2026-11", 40)]);
  const h = await readClientHighlights(client(), ACCESS, NOW);
  expect(h.beforeAfter).toEqual({ fromMonth: "2026-06", from: 300, toMonth: "2026-11", to: 1200 });
});

it("no before/after with fewer than two full months", async () => {
  readGscDailyClicks.mockResolvedValue(daysOf("2026-11", 40));
  const h = await readClientHighlights(client(), ACCESS, NOW);
  expect(h.beforeAfter).toBeNull();
});

it("no before/after when Search Console isn't connected", async () => {
  const h = await readClientHighlights(client(["GOOGLE_GA"]), ACCESS, NOW);
  expect(h.beforeAfter).toBeNull();
  expect(readGscDailyClicks).not.toHaveBeenCalled();
});

it("rankings cover the last 4 full weeks ending 3 days ago", async () => {
  readGscDailyClicks.mockResolvedValue([]);
  const h = await readClientHighlights(client(), ACCESS, NOW);
  const win = readWeeklyQueryPositions.mock.calls[0][2];
  expect(win.currentStart).toBe("2026-11-04");
  expect(win.currentEnd).toBe("2026-12-02");
  expect(h.rankings?.weeks).toHaveLength(4);
  expect(h.rankings?.top3).toBe(1);
});

it("one failing part leaves the other", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  readGscDailyClicks.mockResolvedValue([...daysOf("2026-06", 10), ...daysOf("2026-11", 40)]);
  readWeeklyQueryPositions.mockRejectedValueOnce(new Error("boom"));
  const a = await readClientHighlights(client(), ACCESS, NOW);
  expect(a.rankings).toBeNull();
  expect(a.beforeAfter).not.toBeNull();

  readGscDailyClicks.mockRejectedValueOnce(new Error("boom"));
  const b = await readClientHighlights(client(), ACCESS, NOW);
  expect(b.beforeAfter).toBeNull();
  expect(b.rankings).not.toBeNull();
});

it("before/after reads only daily clicks over the lookback, never the full Search Console section", async () => {
  // The full section totals every query and page over 19 months and the 19 before them: on a
  // client with real history that kept the card (and the reads queued behind it) loading.
  readGscDailyClicks.mockResolvedValue([...daysOf("2026-06", 10), ...daysOf("2026-11", 40)]);
  await readClientHighlights(client(), ACCESS, NOW);
  expect(readSearchAndProfile).not.toHaveBeenCalled();
  expect(readGscDailyClicks).toHaveBeenCalledTimes(1);
  const [, , start, end] = readGscDailyClicks.mock.calls[0];
  expect(start).toBe("2025-05-01");
  expect(end).toBe("2026-12-01");
});
