jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => false }));
jest.mock("@/lib/magnet/clients-admin", () => ({
  createMagnetClient: jest.fn(),
  updateMagnetClient: jest.fn(),
}));

import type { ClientAccount } from "@prisma/client";
import { clientAccountToMagnetPatch } from "../sync-magnet";

const base = {
  businessName: "Acme",
  status: "ACTIVE",
  gaId: "g",
  fbAccountId: "f",
  googleAdsId: "a",
  lsaCustomerId: "l",
  gbpLocationIds: "b",
};

const WITHHELD = ["ga_id", "fb_account_id", "google_ads_id", "lsa_customer_id", "gbp_location_ids"];

it("withholds platform ids for a white-label client", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "a1" } as unknown as ClientAccount);
  for (const k of WITHHELD) expect(p).not.toHaveProperty(k);
  expect(p.business_name).toBe("Acme");
});

it("keeps platform ids for a house client", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "agency_magnet" } as unknown as ClientAccount);
  for (const k of WITHHELD) expect(p).toHaveProperty(k);
});
