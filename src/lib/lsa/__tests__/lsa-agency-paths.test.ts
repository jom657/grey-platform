/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaAutomationConfig: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    lsaLead: { findMany: jest.fn(async () => []), findUnique: jest.fn(), update: jest.fn() },
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    agencyConnection: { findUnique: jest.fn(async () => null) },
  },
}));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(async () => [{ id: 1, business_name: "House", lsa_customer_id: "111", inactive: false }]),
}));
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: jest.fn(async () => null) }));
// B3: an LSA id's owner comes from ClientDataSourceId (no agencyForLsaCustomer).
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: jest.fn(async () => null) }));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return { AgencyConnectionError, getConnectionSecrets: jest.fn() };
});
jest.mock("@/lib/google-drive", () => ({
  isDriveConfigured: () => true,
  ensureChildFolder: jest.fn(async () => "rec-folder"),
  uploadFileToDrive: jest.fn(async () => ({ success: true, fileId: "f1" })),
}));
jest.mock("@/lib/platform/client-drive", () => ({ clientDriveOrNull: jest.fn() }));
jest.mock("../clients", () => {
  const lsaClientRows = jest.fn();
  return {
    lsaDigits: (id: string) => id.replace(/\D/g, ""),
    lsaClientRows,
    lsaClientRowFor: jest.fn(async (id: string) =>
      ((await lsaClientRows()) as { lsaCustomerId: string }[]).find((r) => r.lsaCustomerId.replace(/\D/g, "") === id.replace(/\D/g, "")),
    ),
    readyLsaCustomerIds: jest.fn(async () => new Set()),
  };
});

import { listLsaAccounts } from "@/actions/lsa-automation";
import { AgencyConnectionError, getConnectionSecrets } from "@/lib/agencies/connections";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { getAgencyScope } from "@/lib/agencies/scope";
import { magnetQuery } from "@/lib/magnet/db";
import prisma from "@/lib/prisma";
import { lsaClientRows } from "../clients";
import { syncLeadStatus } from "../portal-sync";
import { resolveLsaRecordingsFolder, uploadCallRecording } from "../recordings-drive";
import { ensureChildFolder, uploadFileToDrive } from "@/lib/google-drive";
import { clientDriveOrNull } from "@/lib/platform/client-drive";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ROW = {
  agencyId: "a1",
  clientAccountId: "c1",
  businessName: "Kogan client",
  projectId: "p5",
  projectName: "Kogan project",
  lsaCustomerId: "333",
  active: true,
  hasFeature: true,
  ready: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  (lsaClientRows as jest.Mock).mockResolvedValue([ROW]);
  (getAgencyScope as jest.Mock).mockResolvedValue(null);
  (clientDriveOrNull as jest.Mock).mockResolvedValue({ account: "platform", drive: GREY });
});
const GREY = { grey: true };

describe("Tools → LSA", () => {
  it("lists every agency's accounts with their project, Magnet's included, without the magnet DB", async () => {
    const MAGNET_ROW = { ...ROW, agencyId: "agency_magnet", clientAccountId: "c_magnet", businessName: "House", projectId: "pm", lsaCustomerId: "111" };
    (lsaClientRows as jest.Mock).mockResolvedValue([MAGNET_ROW, ROW]);
    const rows = await listLsaAccounts();
    expect(rows.find((r) => r.lsaCustomerId === "333")).toMatchObject({ businessName: "Kogan client", projectId: "p5", clientAccountId: "c1" });
    expect(rows.find((r) => r.lsaCustomerId === "111")).toMatchObject({ businessName: "House", projectId: "pm", inactive: false });
    expect(magnetQuery).not.toHaveBeenCalled();
  });

  it("leaves out an agency that doesn't have the tool", async () => {
    (lsaClientRows as jest.Mock).mockResolvedValue([{ ...ROW, hasFeature: false }]);
    expect((await listLsaAccounts()).some((r) => r.lsaCustomerId === "333")).toBe(false);
  });

  it("respects the switcher", async () => {
    (getAgencyScope as jest.Mock).mockResolvedValue("a2");
    expect(await listLsaAccounts()).toEqual([]);
    (getAgencyScope as jest.Mock).mockResolvedValue("a1");
    expect((await listLsaAccounts()).map((r) => r.lsaCustomerId)).toEqual(["333"]);
  });
});

describe("recordings folder", () => {
  it("resolves through the hub for a white-label client", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ project: { googleDriveFolderId: "drive-1" } });
    expect(await resolveLsaRecordingsFolder("333")).toBe("rec-folder");
    expect(clientDriveOrNull).toHaveBeenCalledWith({ clientAccountId: "c1" }, "drive-1", "lsa-recordings");
    expect(ensureChildFolder).toHaveBeenCalledWith("drive-1", "LSA Recording", GREY);
  });

  it("uploads an agency client's recording with the grey Drive", async () => {
    process.env.OUTBOUND_MODE = "live";
    db.clientAccount.findUnique.mockResolvedValue({ project: { googleDriveFolderId: "drive-1" } });
    expect(await uploadCallRecording("rec-folder", "m1", Buffer.from("a"), "333")).toBe("f1");
    expect(uploadFileToDrive).toHaveBeenCalledWith("rec-folder", expect.anything(), GREY);
  });

  it("skips (no env Drive) when the client has no Drive account", async () => {
    process.env.OUTBOUND_MODE = "live";
    db.clientAccount.findUnique.mockResolvedValue({ project: { googleDriveFolderId: "drive-1" } });
    (clientDriveOrNull as jest.Mock).mockResolvedValue(null);
    expect(await resolveLsaRecordingsFolder("333")).toBeNull();
    expect(await uploadCallRecording("rec-folder", "m1", Buffer.from("a"), "333")).toBeNull();
    expect(ensureChildFolder).not.toHaveBeenCalled();
    expect(uploadFileToDrive).not.toHaveBeenCalled();
  });

  it("is null when the project has no Drive folder", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ project: null });
    expect(await resolveLsaRecordingsFolder("333")).toBeNull();
  });
});

describe("portal sync", () => {
  const secrets = getConnectionSecrets as jest.Mock;
  const owner = ownerOfExternalId as jest.Mock;
  beforeEach(() => {
    db.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "333" });
    db.lsaAutomationConfig.findUnique.mockResolvedValue({ portalSyncEnabled: true });
  });

  it("refuses an agency with no LSA portal session of its own (never another agency's session)", async () => {
    owner.mockResolvedValue({ clientAccountId: "c1", agencyId: "a1" });
    secrets.mockRejectedValue(new AgencyConnectionError("LSA_PORTAL", null));
    expect(await syncLeadStatus("333", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(secrets).toHaveBeenCalledWith("a1", "LSA_PORTAL");
    expect(secrets).not.toHaveBeenCalledWith("agency_magnet", "LSA_PORTAL");
    expect(db.lsaLead.update).not.toHaveBeenCalled();
  });

  it("stays off for a grey-only agency: the grey Ads manager brings no portal session", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_grey", agencyId: "agency_grey" });
    secrets.mockRejectedValue(new AgencyConnectionError("LSA_PORTAL", null));
    expect(await syncLeadStatus("333", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(db.lsaLead.update).not.toHaveBeenCalled();
  });

  it("an id on no client has no agency, so no session is read (no house fallback)", async () => {
    owner.mockResolvedValue(null);
    expect(await syncLeadStatus("333", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(secrets).not.toHaveBeenCalled();
  });

  it("agency A's customer id uses agency A's session even when agency B is asking", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_a", agencyId: "agency_a" });
    secrets.mockImplementation(async (agencyId: string) => {
      if (agencyId !== "agency_a") throw new AgencyConnectionError("LSA_PORTAL", null);
      return { session: "" };
    });
    await syncLeadStatus("333", "l1", "BOOKED");
    expect(secrets.mock.calls.map((c) => c[0])).toEqual(["agency_a"]);
  });
});
