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
jest.mock("@/lib/magnet/mapping", () => ({
  buildProjectLookup: jest.fn(async () => new Map([[5, { projectId: "p5", projectName: "Kogan project" }]])),
  resolveMagnetClient: jest.fn(),
}));
jest.mock("@/lib/agencies/scope", () => ({
  getAgencyScope: jest.fn(async () => null),
  scopedMagnetClientIds: jest.fn(async () => null),
}));
jest.mock("@/lib/agencies/google", () => ({
  agencyForLsaCustomer: jest.fn(async () => null),
  agencyManagerId: jest.fn(),
  getAgencyGoogleToken: jest.fn(),
}));
jest.mock("@/lib/google-drive", () => ({
  isDriveConfigured: () => true,
  ensureChildFolder: jest.fn(async () => "rec-folder"),
  uploadFileToDrive: jest.fn(async () => ({ success: true, fileId: "f1" })),
}));
jest.mock("@/lib/platform/client-drive", () => ({ clientDriveOrNull: jest.fn() }));
jest.mock("../clients", () => ({
  lsaDigits: (id: string) => id.replace(/\D/g, ""),
  whiteLabelLsaRows: jest.fn(),
  readyWhiteLabelLsaIds: jest.fn(async () => new Set()),
}));

import { listLsaAccounts } from "@/actions/lsa-automation";
import { agencyForLsaCustomer } from "@/lib/agencies/google";
import { getAgencyScope, scopedMagnetClientIds } from "@/lib/agencies/scope";
import prisma from "@/lib/prisma";
import { whiteLabelLsaRows } from "../clients";
import { syncLeadStatus } from "../portal-sync";
import { resolveLsaRecordingsFolder, uploadCallRecording } from "../recordings-drive";
import { ensureChildFolder, uploadFileToDrive } from "@/lib/google-drive";
import { clientDriveOrNull } from "@/lib/platform/client-drive";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ROW = {
  agencyId: "a1",
  clientAccountId: "c1",
  magnetClientId: 5,
  businessName: "Kogan client",
  lsaCustomerId: "333",
  active: true,
  hasFeature: true,
  ready: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  (whiteLabelLsaRows as jest.Mock).mockResolvedValue([ROW]);
  (getAgencyScope as jest.Mock).mockResolvedValue(null);
  (scopedMagnetClientIds as jest.Mock).mockResolvedValue(null);
  (clientDriveOrNull as jest.Mock).mockResolvedValue({ account: "platform", drive: GREY });
});
const GREY = { grey: true };

describe("Tools → LSA", () => {
  it("lists white-label accounts with their project", async () => {
    const rows = await listLsaAccounts();
    const row = rows.find((r) => r.lsaCustomerId === "333");
    expect(row).toMatchObject({ businessName: "Kogan client", projectId: "p5" });
    expect(rows.some((r) => r.lsaCustomerId === "111")).toBe(true);
  });

  it("leaves out an agency that doesn't have the tool", async () => {
    (whiteLabelLsaRows as jest.Mock).mockResolvedValue([{ ...ROW, hasFeature: false }]);
    expect((await listLsaAccounts()).some((r) => r.lsaCustomerId === "333")).toBe(false);
  });

  it("respects the switcher", async () => {
    (getAgencyScope as jest.Mock).mockResolvedValue("a2");
    (scopedMagnetClientIds as jest.Mock).mockResolvedValue(new Set());
    expect(await listLsaAccounts()).toEqual([]);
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
  it("refuses an agency with no LSA portal session of its own (never another agency's session)", async () => {
    (agencyForLsaCustomer as jest.Mock).mockResolvedValue("a1");
    db.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "333" });
    db.lsaAutomationConfig.findUnique.mockResolvedValue({ portalSyncEnabled: true });
    expect(await syncLeadStatus("333", "l1", "BOOKED")).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(db.lsaLead.update).not.toHaveBeenCalled();
  });
});
