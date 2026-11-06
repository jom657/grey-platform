jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agencyConnection: { findUnique: jest.fn() },
    clientAccount: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true }));
jest.mock("@/lib/magnet/clients-admin", () => ({
  createMagnetClient: jest.fn(),
  updateMagnetClient: jest.fn(),
}));

import type { ClientAccount } from "@prisma/client";
import prisma from "@/lib/prisma";
import { updateMagnetClient } from "@/lib/magnet/clients-admin";
import { clientAccountToMagnetPatch, pushAgencyGbpIds, syncClientAccountToMagnet } from "../sync-magnet";

const base = {
  businessName: "Acme",
  status: "ACTIVE",
  gaId: "g",
  fbAccountId: "f",
  googleAdsId: "a",
  lsaCustomerId: "l",
  gbpLocationIds: "b",
};
const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const WITHHELD = ["ga_id", "fb_account_id", "google_ads_id", "lsa_customer_id", "gbp_location_ids"];

beforeEach(() => jest.clearAllMocks());

it("withholds platform ids for a white-label client", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "a1" } as unknown as ClientAccount);
  for (const k of WITHHELD) expect(p).not.toHaveProperty(k);
  expect(p.business_name).toBe("Acme");
});

it("keeps platform ids for a house client", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "agency_magnet" } as unknown as ClientAccount);
  for (const k of WITHHELD) expect(p).toHaveProperty(k);
});

it("pushes GBP ids for a white-label client when asked, and still withholds the rest", () => {
  const p = clientAccountToMagnetPatch(
    { ...base, agencyId: "a1" } as unknown as ClientAccount,
    { pushGbpIds: true },
  );
  expect(p.gbp_location_ids).toBe("b");
  for (const k of ["ga_id", "fb_account_id", "google_ads_id", "lsa_customer_id"]) expect(p).not.toHaveProperty(k);
});

describe("syncClientAccountToMagnet", () => {
  const account = { ...base, agencyId: "a1", magnetClientId: 5 } as unknown as ClientAccount;

  it("pushes GBP ids once the agency's Google login is connected", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED" });
    await syncClientAccountToMagnet(account);
    expect((updateMagnetClient as jest.Mock).mock.calls[0][1].gbp_location_ids).toBe("b");
  });

  it("withholds them while it isn't", async () => {
    db.agencyConnection.findUnique.mockResolvedValue(null);
    await syncClientAccountToMagnet(account);
    expect((updateMagnetClient as jest.Mock).mock.calls[0][1]).not.toHaveProperty("gbp_location_ids");
  });
});

describe("pushAgencyGbpIds", () => {
  it("pushes only GBP ids for the agency's linked clients, and one failure doesn't stop the rest", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { magnetClientId: 1, gbpLocationIds: "x" },
      { magnetClientId: 2, gbpLocationIds: "y" },
    ]);
    (updateMagnetClient as jest.Mock).mockRejectedValueOnce(new Error("boom"));
    await pushAgencyGbpIds("a1");
    expect(updateMagnetClient).toHaveBeenCalledWith(2, { gbp_location_ids: "y" });
  });
});
