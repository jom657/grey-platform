jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agencyConnection: { findUnique: jest.fn() },
    platformConnection: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
    clientAccount: { findMany: jest.fn(), update: jest.fn() },
    project: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true }));
jest.mock("@/lib/magnet/clients-admin", () => ({
  createMagnetClient: jest.fn(),
  updateMagnetClient: jest.fn(),
  setMagnetGbpLogin: jest.fn(),
}));

import type { ClientAccount } from "@prisma/client";
import prisma from "@/lib/prisma";
import { setMagnetGbpLogin, updateMagnetClient } from "@/lib/magnet/clients-admin";
import {
  clientAccountToMagnetPatch,
  pullAgencyGbpIds,
  pushAgencyGbpIds,
  syncClientAccountToMagnet,
} from "../sync-magnet";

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
const update = updateMagnetClient as jest.Mock;
const setLogin = setMagnetGbpLogin as jest.Mock;
const IDS = ["ga_id", "fb_account_id", "google_ads_id", "lsa_customer_id", "gbp_location_ids"];

function gbpReady(ready: boolean) {
  db.agencyConnection.findUnique.mockResolvedValue(ready ? { status: "CONNECTED" } : null);
  db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:gbp"] });
}

beforeEach(() => {
  jest.clearAllMocks();
  update.mockResolvedValue({});
  setLogin.mockResolvedValue(undefined);
});

it("clears our platform ids for a white-label client, so a moved client stops using our logins", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "a1" } as unknown as ClientAccount);
  for (const k of IDS) expect(p).toHaveProperty(k, null);
  expect(p.business_name).toBe("Acme");
});

it("keeps platform ids for a house client", () => {
  const p = clientAccountToMagnetPatch({ ...base, agencyId: "agency_magnet" } as unknown as ClientAccount);
  expect(p.ga_id).toBe("g");
  expect(p.gbp_location_ids).toBe("b");
});

describe("syncClientAccountToMagnet", () => {
  const account = { ...base, agencyId: "a1", magnetClientId: 5 } as unknown as ClientAccount;

  it("names the agency's login before sending GBP ids, once the login works", async () => {
    gbpReady(true);
    await syncClientAccountToMagnet(account);
    expect(setLogin).toHaveBeenCalledWith(5, "a1");
    expect(update).toHaveBeenLastCalledWith(5, { gbp_location_ids: "b" });
    expect(setLogin.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder.at(-1)!);
  });

  it("sends no GBP ids when the login isn't connected", async () => {
    gbpReady(false);
    await syncClientAccountToMagnet(account);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].gbp_location_ids).toBeNull();
  });

  it("sends no GBP ids when the agency doesn't have GBP turned on", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED" });
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
    await syncClientAccountToMagnet(account);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("sends no GBP ids if the login can't be named (column missing), rather than risk our login", async () => {
    gbpReady(true);
    setLogin.mockRejectedValue(new Error('column "gbp_login" does not exist'));
    jest.spyOn(console, "error").mockImplementation(() => {});
    await syncClientAccountToMagnet(account);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].gbp_location_ids).toBeNull();
  });
});

describe("pushAgencyGbpIds", () => {
  it("names the login and pushes GBP ids for each linked client; one failure doesn't stop the rest", async () => {
    gbpReady(true);
    db.clientAccount.findMany.mockResolvedValue([
      { magnetClientId: 1, gbpLocationIds: "x" },
      { magnetClientId: 2, gbpLocationIds: "y" },
    ]);
    update.mockRejectedValueOnce(new Error("boom"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    await pushAgencyGbpIds("a1");
    expect(setLogin).toHaveBeenCalledWith(2, "a1");
    expect(update).toHaveBeenCalledWith(2, { gbp_location_ids: "y" });
  });

  it("pushes nothing for an agency on the platform grey account (no own GBP row): grey-label rule 6", async () => {
    gbpReady(false);
    db.platformConnection.findUnique.mockResolvedValue({ status: "CONNECTED", secretsEnc: "x", accountEmail: "info@team.marketing" });
    await pushAgencyGbpIds("a1");
    expect(db.clientAccount.findMany).not.toHaveBeenCalled();
    expect(setLogin).not.toHaveBeenCalled();
  });

  it("pushes nothing when the agency can't use GBP", async () => {
    gbpReady(false);
    await pushAgencyGbpIds("a1");
    expect(db.clientAccount.findMany).not.toHaveBeenCalled();
  });
});

it("pullAgencyGbpIds clears GBP ids from every linked client of the agency", async () => {
  db.clientAccount.findMany.mockResolvedValue([{ magnetClientId: 1 }, { magnetClientId: 2 }]);
  await pullAgencyGbpIds("a1");
  expect(update).toHaveBeenCalledWith(1, { gbp_location_ids: null });
  expect(update).toHaveBeenCalledWith(2, { gbp_location_ids: null });
});
