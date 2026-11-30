/**
 * @jest-environment node
 */
// Agency clients' Drive folders live in the platform grey account's Drive,
// never in Magnet's (env) Drive.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({ ensureChildFolder: jest.fn(), getDriveClient: jest.fn() }));
jest.mock("@/lib/platform/google", () => ({ getPlatformDriveClient: jest.fn() }));

import prisma from "@/lib/prisma";
import { ensureChildFolder, getDriveClient } from "@/lib/google-drive";
import { getPlatformDriveClient } from "@/lib/platform/google";
import { ensureAgencyDriveFolder, ensureClientDriveFolder } from "@/lib/agencies/drive-folders";

const agencyFind = prisma.agency.findUnique as jest.Mock;
const clientFind = prisma.clientAccount.findUnique as jest.Mock;
const ensure = ensureChildFolder as jest.Mock;
const platformDrive = getPlatformDriveClient as jest.Mock;
const ENV = { ...process.env };
const greyDrive = { grey: true };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_DRIVE_ROOT_ID = "grey-root";
  process.env.OUTBOUND_MODE = "live";
  ensure.mockImplementation(async (parent: string, name: string) => `${parent}/${name}`);
  platformDrive.mockResolvedValue(greyDrive);
});
afterAll(() => {
  process.env = ENV;
});

describe("white-label client", () => {
  beforeEach(() => {
    clientFind.mockResolvedValue({ businessName: "Acme / Plumbing", agencyId: "a1" });
    agencyFind.mockResolvedValue({ name: "Canary A", kind: "WHITE_LABEL" });
  });

  it("uses the platform Drive client under PLATFORM_DRIVE_ROOT_ID", async () => {
    expect(await ensureClientDriveFolder("c1")).toBe("grey-root/Canary A/Acme - Plumbing");
    expect(ensure).toHaveBeenNthCalledWith(1, "grey-root", "Canary A", greyDrive);
    expect(ensure).toHaveBeenNthCalledWith(2, "grey-root/Canary A", "Acme - Plumbing", greyDrive);
    expect(getDriveClient).not.toHaveBeenCalled();
  });

  it("returns null with no platform connection and never touches the env Drive", async () => {
    platformDrive.mockResolvedValue(null);
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
    expect(getDriveClient).not.toHaveBeenCalled();
  });

  it("stops when the agency folder can't be made", async () => {
    ensure.mockResolvedValueOnce(null);
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it("OUTBOUND_MODE=off: nothing is made and no grey token is fetched", async () => {
    process.env.OUTBOUND_MODE = "off";
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(platformDrive).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("returns null when PLATFORM_DRIVE_ROOT_ID is unset", async () => {
    delete process.env.PLATFORM_DRIVE_ROOT_ID;
    expect(await ensureAgencyDriveFolder("a1")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
    expect(platformDrive).not.toHaveBeenCalled();
  });
});

describe("house client", () => {
  it("keeps today's behaviour (no agency folder) and never uses the platform Drive", async () => {
    clientFind.mockResolvedValue({ businessName: "Acme", agencyId: "agency_magnet" });
    agencyFind.mockResolvedValue({ name: "Magnet Marketing", kind: "HOUSE" });
    expect(await ensureClientDriveFolder("c1")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
    expect(platformDrive).not.toHaveBeenCalled();
  });
});
