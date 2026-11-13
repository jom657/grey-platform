/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findUnique: jest.fn() } } }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(async () => []) }));
jest.mock("@/lib/magnet/detailed-queries", () => ({ gscSection: jest.fn() }));
jest.mock("@/lib/magnet/gbp-queries", () => ({
  findStaleLocations: jest.fn(),
  gbpGlobalLatestDate: jest.fn(),
  gbpLatestDates: jest.fn(),
  gbpLocationIdsOf: jest.fn(() => []),
  gbpTotalsByLocation: jest.fn(),
}));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn() }));
jest.mock("../map-facts", () => ({ mapFacts: jest.fn() }));

import prisma from "@/lib/prisma";
import { mapFacts } from "../map-facts";
import { buildMonthFacts } from "../facts";
import type { MagnetClient } from "@/lib/magnet/types";

it("a failing map query leaves maps empty instead of failing the whole month", async () => {
  (prisma.clientAccount.findUnique as jest.Mock).mockResolvedValue({ id: "c1" });
  (mapFacts as jest.Mock).mockRejectedValue(new Error('relation "MapGridRun" does not exist'));
  const client = { id: 7, business_name: "Acme", ga_id: null, website: null } as unknown as MagnetClient;
  const f = await buildMonthFacts(client, "2026-10");
  expect(f.maps).toBeNull();
  expect(f.businessName).toBe("Acme");
});
