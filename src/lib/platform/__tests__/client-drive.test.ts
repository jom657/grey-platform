/**
 * @jest-environment node
 */
// Agency clients' Drive work runs on the platform grey account, house clients'
// on Magnet's env Drive, and nothing falls back to the env Drive.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({ getDriveClient: jest.fn(), getDriveAccessToken: jest.fn() }));
jest.mock("@/lib/platform/google", () => ({ getPlatformDriveClient: jest.fn(), getPlatformGoogleToken: jest.fn() }));

import prisma from "@/lib/prisma";
import { getDriveAccessToken, getDriveClient } from "@/lib/google-drive";
import { getPlatformDriveClient, getPlatformGoogleToken } from "@/lib/platform/google";
import { clientDriveOrNull, DriveAccountError, getClientDrive } from "@/lib/platform/client-drive";

const clientFind = prisma.clientAccount.findUnique as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const envDrive = getDriveClient as jest.Mock;
const envToken = getDriveAccessToken as jest.Mock;
const greyDrive = getPlatformDriveClient as jest.Mock;
const greyToken = getPlatformGoogleToken as jest.Mock;
const ENV = { ...process.env };
const HOUSE = { agency: { kind: "HOUSE" } };
const AGENCY = { agency: { kind: "WHITE_LABEL" } };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTBOUND_MODE = "live";
  envDrive.mockReturnValue({ env: true });
  envToken.mockResolvedValue("env-token");
  greyDrive.mockResolvedValue({ grey: true });
  greyToken.mockResolvedValue("grey-token");
});
afterAll(() => {
  process.env = ENV;
});

describe("house client", () => {
  it("uses the env Drive and never the grey account", async () => {
    clientFind.mockResolvedValue(HOUSE);
    const cd = await getClientDrive({ clientAccountId: "c1" }, "folder");
    expect(cd.account).toBe("house");
    expect(cd.drive).toEqual({ env: true });
    expect(await cd.accessToken()).toBe("env-token");
    expect(greyDrive).not.toHaveBeenCalled();
    expect(greyToken).not.toHaveBeenCalled();
  });

  it("treats owner-less work and client-less projects as house", async () => {
    expect((await getClientDrive(null, "f")).account).toBe("house");
    expect((await getClientDrive({ clientAccountId: null }, "f")).account).toBe("house");
    projectFind.mockResolvedValue({ clientAccount: null });
    expect((await getClientDrive({ projectId: "p1" }, "f")).account).toBe("house");
    expect(greyDrive).not.toHaveBeenCalled();
  });

  it("refuses when the env Drive isn't configured", async () => {
    clientFind.mockResolvedValue(HOUSE);
    envDrive.mockReturnValue(null);
    await expect(getClientDrive({ clientAccountId: "c1" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
  });
});

describe("agency client", () => {
  it("uses the grey Drive and token, never the env Drive", async () => {
    clientFind.mockResolvedValue(AGENCY);
    const cd = await getClientDrive({ clientAccountId: "c1" }, "folder");
    expect(cd.account).toBe("platform");
    expect(cd.drive).toEqual({ grey: true });
    expect(await cd.accessToken()).toBe("grey-token");
    expect(envDrive).not.toHaveBeenCalled();
    expect(envToken).not.toHaveBeenCalled();
  });

  it("resolves a project through its client's agency", async () => {
    projectFind.mockResolvedValue({ clientAccount: AGENCY });
    expect((await getClientDrive({ projectId: "p1" }, "f")).account).toBe("platform");
    expect(envDrive).not.toHaveBeenCalled();
  });

  it("refuses with no grey account and never calls the env Drive", async () => {
    clientFind.mockResolvedValue(AGENCY);
    greyDrive.mockResolvedValue(null);
    await expect(getClientDrive({ clientAccountId: "c1" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
    expect(await clientDriveOrNull({ clientAccountId: "c1" }, "f", "test")).toBeNull();
    expect(envDrive).not.toHaveBeenCalled();
    expect(envToken).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off: refused before any grey token fetch", async () => {
    process.env.OUTBOUND_MODE = "off";
    clientFind.mockResolvedValue(AGENCY);
    await expect(getClientDrive({ clientAccountId: "c1" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
    expect(greyDrive).not.toHaveBeenCalled();
    expect(greyToken).not.toHaveBeenCalled();
    expect(envDrive).not.toHaveBeenCalled();
  });

  it("test mode allows only allowlisted targets", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "ok-folder";
    clientFind.mockResolvedValue(AGENCY);
    expect((await getClientDrive({ clientAccountId: "c1" }, "ok-folder")).account).toBe("platform");
    await expect(getClientDrive({ clientAccountId: "c1" }, "other")).rejects.toBeInstanceOf(DriveAccountError);
    expect(greyDrive).toHaveBeenCalledTimes(1);
  });
});
