/**
 * @jest-environment node
 */
// Drive work (Task B0 + review ruling): the house agency (Magnet) runs on its own
// GOOGLE_DRIVE login, else the grey account; a white-label agency always runs on
// the grey Drive, where its client folders are created (it can't connect its own
// Drive yet). Owner-less work belongs to the house agency. There is no env Drive.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/google", () => ({ resolveAgencyGoogle: jest.fn() }));
jest.mock("@/lib/platform/google", () => ({ getPlatformGoogleToken: jest.fn() }));
jest.mock("@/lib/platform/connections", () => {
  class PlatformConnectionError extends Error {}
  return { PlatformConnectionError, getPlatformConnection: jest.fn() };
});
jest.mock("@/lib/agencies/google-oauth", () => ({
  googleClientFor: jest.fn(() => ({ id: "plat-id", secret: "plat-secret" })),
}));
jest.mock("googleapis", () => {
  class OAuth2 {
    creds: unknown;
    setCredentials(c: unknown) {
      this.creds = c;
    }
  }
  return { google: { auth: { OAuth2 }, drive: (opts: { auth: OAuth2 }) => ({ drive: true, auth: opts.auth }) } };
});

import prisma from "@/lib/prisma";
import { resolveAgencyGoogle } from "@/lib/agencies/google";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { PlatformConnectionError, getPlatformConnection } from "@/lib/platform/connections";
import { getPlatformGoogleToken } from "@/lib/platform/google";
import {
  clientDriveOrNull,
  DriveAccountError,
  driveAgencyFor,
  getClientDrive,
  isHouseOwner,
} from "@/lib/platform/client-drive";

const clientFind = prisma.clientAccount.findUnique as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const agencyFind = prisma.agency.findUnique as jest.Mock;
const resolve = resolveAgencyGoogle as jest.Mock;
const greyToken = getPlatformGoogleToken as jest.Mock;
const greyConn = getPlatformConnection as jest.Mock;
const ENV = { ...process.env };

/** Drive logins by agency: "own", "grey", "broken" or "none". */
let logins: Record<string, "own" | "grey" | "broken" | "none"> = {};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTBOUND_MODE = "live";
  logins = { agency_magnet: "own", agency_b: "grey" };
  resolve.mockImplementation(async (agencyId: string, service: string) => {
    expect(service).toBe("GOOGLE_DRIVE");
    const l = logins[agencyId] ?? "none";
    if (l === "own") return { kind: "AGENCY", accessToken: `own-${agencyId}`, accountEmail: `drive@${agencyId}.test` };
    if (l === "grey") return { kind: "GREY", accessToken: "grey-token", accountEmail: "info@team.marketing" };
    if (l === "broken") throw new AgencyConnectionError("GOOGLE_DRIVE", null);
    throw new PlatformConnectionError("GOOGLE");
  });
  greyToken.mockResolvedValue("grey-token");
  greyConn.mockResolvedValue({ accountEmail: "info@team.marketing" });
  agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    kind: where.id === "agency_magnet" ? "HOUSE" : "WHITE_LABEL",
  }));
});
afterAll(() => {
  process.env = ENV;
});

describe("which agency's Drive", () => {
  it("owner-less work and a client-less id are the house agency's", async () => {
    expect(await driveAgencyFor(null)).toBe("agency_magnet");
    expect(await driveAgencyFor({ clientAccountId: null })).toBe("agency_magnet");
  });

  it("a client's agency, and a project's own agency", async () => {
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    expect(await driveAgencyFor({ clientAccountId: "c1" })).toBe("agency_b");
    projectFind.mockResolvedValue({ agencyId: "agency_magnet" });
    expect(await driveAgencyFor({ projectId: "p1" })).toBe("agency_magnet");
  });

  it("isHouseOwner is about Magnet's folder layout, not the login", async () => {
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    expect(await isHouseOwner({ clientAccountId: "c1" })).toBe(false);
    expect(await isHouseOwner(null)).toBe(true);
  });
});

describe("Magnet (house agency)", () => {
  it("uses Magnet's own Drive login and token", async () => {
    clientFind.mockResolvedValue({ agencyId: "agency_magnet" });
    const cd = await getClientDrive({ clientAccountId: "c1" }, "folder");
    expect(cd.account).toBe("agency");
    expect(cd.accountEmail).toBe("drive@agency_magnet.test");
    expect(await cd.accessToken()).toBe("own-agency_magnet");
    expect(resolve).toHaveBeenCalledWith("agency_magnet", "GOOGLE_DRIVE");
  });

  it("no own Drive: the grey account", async () => {
    logins.agency_magnet = "grey";
    const cd = await getClientDrive(null, "folder");
    expect(cd.account).toBe("platform");
  });

  it("a BROKEN own Drive is refused (no grey fallback)", async () => {
    logins.agency_magnet = "broken";
    await expect(getClientDrive(null, "f")).rejects.toBeInstanceOf(DriveAccountError);
    expect(await clientDriveOrNull(null, "f", "test")).toBeNull();
  });
});

describe("a white-label agency", () => {
  it("uses its own Drive when it has one (grey-label rule 1)", async () => {
    logins.agency_b = "own";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    const cd = await getClientDrive({ clientAccountId: "c2" }, "f");
    expect(cd.account).toBe("agency");
    expect(cd.accountEmail).toBe("drive@agency_b.test");
    expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_DRIVE");
  });

  it("with no own Drive it uses the grey account", async () => {
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    const cd = await getClientDrive({ clientAccountId: "c2" }, "f");
    expect(cd.account).toBe("platform");
    expect(cd.accountEmail).toBe("info@team.marketing");
  });

  it("a BROKEN own Drive is refused, not replaced by grey", async () => {
    logins.agency_b = "broken";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    await expect(getClientDrive({ clientAccountId: "c2" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
    expect(greyToken).not.toHaveBeenCalled();
  });

  it("never touches Magnet's login (cross-agency)", async () => {
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    await getClientDrive({ clientAccountId: "c2" }, "f");
    expect(resolve).not.toHaveBeenCalledWith("agency_magnet", "GOOGLE_DRIVE");
  });

  it("no grey account: refused", async () => {
    logins.agency_b = "none";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    await expect(getClientDrive({ clientAccountId: "c2" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
  });
});

describe("safe mode", () => {
  it("OUTBOUND_MODE=off: refused before any login is resolved, for every agency", async () => {
    process.env.OUTBOUND_MODE = "off";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    await expect(getClientDrive({ clientAccountId: "c2" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
    await expect(getClientDrive(null, "f")).rejects.toBeInstanceOf(DriveAccountError);
    expect(resolve).not.toHaveBeenCalled();
    expect(greyToken).not.toHaveBeenCalled();
  });

  it("test mode allows only allowlisted targets", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "ok-folder";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    expect((await getClientDrive({ clientAccountId: "c2" }, "ok-folder")).account).toBe("platform");
    await expect(getClientDrive({ clientAccountId: "c2" }, "other")).rejects.toBeInstanceOf(DriveAccountError);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("an agent deliverable passes under off only with AGENTS=on, on the client agency's own login (rule 1)", async () => {
    process.env.OUTBOUND_MODE = "off";
    clientFind.mockResolvedValue({ agencyId: "agency_b" });
    logins.agency_b = "own";
    try {
      await expect(getClientDrive({ clientAccountId: "c2" }, "f", { reason: "agent-deliverable" })).rejects.toBeInstanceOf(DriveAccountError);
      process.env.AGENTS = "on";
      await expect(getClientDrive({ clientAccountId: "c2" }, "f")).rejects.toBeInstanceOf(DriveAccountError);
      const d = await getClientDrive({ clientAccountId: "c2" }, "f", { reason: "agent-deliverable" });
      expect(d.account).toBe("agency");
      expect(resolve).toHaveBeenCalledWith("agency_b", "GOOGLE_DRIVE");
    } finally {
      delete process.env.AGENTS;
    }
  });
});
