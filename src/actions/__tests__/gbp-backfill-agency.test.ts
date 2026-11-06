/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: () => true }));
jest.mock("@/lib/gbp/linkage", () => ({
  ...jest.requireActual("@/lib/gbp/linkage"),
  resolveGbpLinkage: jest.fn(),
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true, magnetQuery: jest.fn(async () => []) }));
jest.mock("@/lib/magnet/clients-admin", () => ({ updateMagnetClient: jest.fn(), createMagnetClient: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), update: jest.fn() },
    agencyConnection: { findUnique: jest.fn() },
  },
}));

import { applyGbpBackfill } from "@/actions/gbp";
import { resolveGbpLinkage } from "@/lib/gbp/linkage";
import { updateMagnetClient } from "@/lib/magnet/clients-admin";
import prisma from "@/lib/prisma";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const NAME = "accounts/1/locations/9";

beforeEach(() => {
  jest.clearAllMocks();
  (resolveGbpLinkage as jest.Mock).mockResolvedValue({
    locations: [{ name: NAME, title: "X" }],
    ownerByLocation: new Map(),
    locationsByClient: new Map(),
    agencyByLocation: new Map([[NAME, "a1"]]),
  });
  db.clientAccount.findUnique.mockResolvedValue({ gbpLocationIds: null, magnetClientId: 5, agencyId: "a1" });
  db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED" });
});

it("applyGbpBackfill refuses a location from another agency's login", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ gbpLocationIds: null, magnetClientId: 5, agencyId: "agency_magnet" });
  const r = await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(r.applied).toBe(0);
  expect(db.clientAccount.update).not.toHaveBeenCalled();
});

it("assigns a location to a client of the same agency and pushes it once connected", async () => {
  const r = await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(r.applied).toBe(1);
  expect(updateMagnetClient).toHaveBeenCalledWith(5, { gbp_location_ids: "9" });
});

it("doesn't push to analytics while the agency's login isn't connected", async () => {
  db.agencyConnection.findUnique.mockResolvedValue(null);
  await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(updateMagnetClient).not.toHaveBeenCalled();
});
