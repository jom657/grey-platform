/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({ ensureChildFolder: jest.fn() }));

import prisma from "@/lib/prisma";
import { ensureChildFolder } from "@/lib/google-drive";
import {
  WHITE_LABEL_DRIVE_ROOT,
  ensureAgencyDriveFolder,
  ensureClientDriveFolder,
} from "@/lib/agencies/drive-folders";

const agencyFind = prisma.agency.findUnique as jest.Mock;
const clientFind = prisma.clientAccount.findUnique as jest.Mock;
const ensure = ensureChildFolder as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  ensure.mockImplementation(async (parent: string, name: string) => `${parent}/${name}`);
});

describe("ensureAgencyDriveFolder", () => {
  it("makes the white-label agency's folder under the root", async () => {
    agencyFind.mockResolvedValue({ name: "Kogan", kind: "WHITE_LABEL" });
    expect(await ensureAgencyDriveFolder("a1")).toBe(`${WHITE_LABEL_DRIVE_ROOT}/Kogan`);
  });

  it("makes nothing for the house agency", async () => {
    agencyFind.mockResolvedValue({ name: "Magnet Marketing", kind: "HOUSE" });
    expect(await ensureAgencyDriveFolder("agency_magnet")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });
});

describe("ensureClientDriveFolder", () => {
  it("makes the client's folder inside its agency's folder", async () => {
    clientFind.mockResolvedValue({ businessName: "Acme / Plumbing", agencyId: "a1" });
    agencyFind.mockResolvedValue({ name: "Kogan", kind: "WHITE_LABEL" });
    expect(await ensureClientDriveFolder("c1")).toBe(`${WHITE_LABEL_DRIVE_ROOT}/Kogan/Acme - Plumbing`);
  });

  it("makes nothing for a house client", async () => {
    clientFind.mockResolvedValue({ businessName: "Acme", agencyId: "agency_magnet" });
    agencyFind.mockResolvedValue({ name: "Magnet Marketing", kind: "HOUSE" });
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("stops when the agency folder can't be made", async () => {
    clientFind.mockResolvedValue({ businessName: "Acme", agencyId: "a1" });
    agencyFind.mockResolvedValue({ name: "Kogan", kind: "WHITE_LABEL" });
    ensure.mockResolvedValueOnce(null);
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(ensure).toHaveBeenCalledTimes(1);
  });
});
