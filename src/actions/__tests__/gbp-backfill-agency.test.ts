/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/linkage", () => ({
  ...jest.requireActual("@/lib/gbp/linkage"),
  resolveGbpLinkage: jest.fn(),
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true, magnetQuery: jest.fn(async () => []) }));
jest.mock("@/lib/magnet/clients-admin", () => ({
  updateMagnetClient: jest.fn(),
  createMagnetClient: jest.fn(),
  setMagnetGbpLogin: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), update: jest.fn() },
    agencyConnection: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn(async () => ({ kind: "WHITE_LABEL", features: ["tool:gbp"] })) },
  },
}));

import { applyGbpBackfill } from "@/actions/gbp";
import { resolveGbpLinkage } from "@/lib/gbp/linkage";
import { setMagnetGbpLogin, updateMagnetClient } from "@/lib/magnet/clients-admin";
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

it("assigns a location to a client of the same agency and pushes it once connected, naming the agency's login first", async () => {
  const r = await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(r.applied).toBe(1);
  expect(setMagnetGbpLogin).toHaveBeenCalledWith(5, "a1");
  expect(updateMagnetClient).toHaveBeenCalledWith(5, { gbp_location_ids: "9" });
  expect((setMagnetGbpLogin as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
    (updateMagnetClient as jest.Mock).mock.invocationCallOrder[0],
  );
});

it("doesn't push when the agency's login can't be named", async () => {
  (setMagnetGbpLogin as jest.Mock).mockRejectedValueOnce(new Error("no column"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(updateMagnetClient).not.toHaveBeenCalled();
});

it("doesn't push to analytics while the agency's login isn't connected", async () => {
  db.agencyConnection.findUnique.mockResolvedValue(null);
  await applyGbpBackfill([{ clientAccountId: "c1", locationId: "9" }]);
  expect(updateMagnetClient).not.toHaveBeenCalled();
});
