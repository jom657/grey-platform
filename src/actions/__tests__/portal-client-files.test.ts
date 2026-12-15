const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
const listClientFiles = jest.fn();
jest.mock("@/lib/team-mcp/files", () => ({ listClientFiles: (...a: unknown[]) => listClientFiles(...a) }));

import { listPortalClientFiles } from "../portal-client-files";

const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };

beforeEach(() => {
  jest.clearAllMocks();
  listClientFiles.mockResolvedValue([]);
});

describe("listPortalClientFiles", () => {
  it("returns [] when signed out and reads nothing", async () => {
    portalAuth.mockResolvedValue(null);
    expect(await listPortalClientFiles("c1")).toEqual([]);
    expect(listClientFiles).not.toHaveBeenCalled();
  });

  it("passes the session's agency id, never one from the caller", async () => {
    portalAuth.mockResolvedValue(staffB);
    const rows = [{ id: "f1", name: "call.mp3" }];
    listClientFiles.mockResolvedValue(rows);
    expect(await listPortalClientFiles("c1")).toBe(rows);
    expect(listClientFiles).toHaveBeenCalledWith("B", "c1");
  });

  it("agency B asking for agency A's client gets [] (the tenant read finds nothing)", async () => {
    portalAuth.mockResolvedValue(staffB);
    listClientFiles.mockImplementation(async (agencyId: string, clientId: string) => (agencyId === "A" && clientId === "cA" ? [{ id: "x" }] : []));
    expect(await listPortalClientFiles("cA")).toEqual([]);
  });

  it("rejects a non-string or empty client id", async () => {
    portalAuth.mockResolvedValue(staffB);
    expect(await listPortalClientFiles("")).toEqual([]);
    expect(listClientFiles).not.toHaveBeenCalled();
  });
});
