/**
 * @jest-environment node
 */
const mockPrisma = { mapGridRun: { aggregate: jest.fn() } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma }));

import { agencyMapGridSpend } from "../spend";

beforeEach(() => jest.clearAllMocks());

it("sums this UTC month's platform scans of the agency's clients", async () => {
  mockPrisma.mapGridRun.aggregate.mockResolvedValue({ _sum: { costUsd: 0.5880000001 }, _count: { _all: 3 } });
  const r = await agencyMapGridSpend("agency_b", new Date("2026-12-07T15:00:00Z"));
  expect(r).toEqual({ usd: 0.59, scans: 3 });
  expect(mockPrisma.mapGridRun.aggregate).toHaveBeenCalledWith({
    where: {
      source: "PLATFORM",
      grid: { clientAccount: { agencyId: "agency_b" } },
      ranAt: { gte: new Date("2026-12-01T00:00:00Z"), lt: new Date("2027-01-01T00:00:00Z") },
      // Zero-cost runs (failed before any paid call) aren't scans the agency paid for.
      costUsd: { gt: 0 },
    },
    _sum: { costUsd: true },
    _count: { _all: true },
  });
});

it("no scans → $0 and 0", async () => {
  mockPrisma.mapGridRun.aggregate.mockResolvedValue({ _sum: { costUsd: null }, _count: { _all: 0 } });
  await expect(agencyMapGridSpend("agency_b", new Date("2026-12-31T23:59:59Z"))).resolves.toEqual({ usd: 0, scans: 0 });
});
