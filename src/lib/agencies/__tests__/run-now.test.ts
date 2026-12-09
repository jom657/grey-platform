jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { agencyMayRunNow, portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_PERMISSIONS, RUN_NOW_REFUSED, runNowPermission } from "@/lib/agencies/constants";
import type { PortalContext } from "@/lib/auth";

const findUnique = (prisma as unknown as { agency: { findUnique: jest.Mock } }).agency.findUnique;

beforeEach(() => jest.clearAllMocks());

describe("run now keys", () => {
  it("has five keys and the refusal copy", () => {
    expect(RUN_NOW_PERMISSIONS).toEqual(["run:gbp", "run:lsa", "run:content", "run:seo-fixes", "run:map-grids"]);
    expect(runNowPermission("gbp")).toBe("run:gbp");
    expect(RUN_NOW_REFUSED).toBe("Ask your account manager to run this.");
  });
});

describe("agencyMayRunNow", () => {
  it("is false without the run key", () => {
    expect(agencyMayRunNow({ kind: "WHITE_LABEL", features: ["tool:map-grids"] }, "map-grids")).toBe(false);
  });
  it("is true with the tool and the run key", () => {
    expect(agencyMayRunNow({ kind: "WHITE_LABEL", features: ["tool:map-grids", "run:map-grids"] }, "map-grids")).toBe(true);
  });
  it("is false with the run key but the tool off", () => {
    expect(agencyMayRunNow({ kind: "WHITE_LABEL", features: ["run:map-grids"] }, "map-grids")).toBe(false);
  });
});

describe("portalMayRunNow", () => {
  it("is true for the team without reading the database", async () => {
    const me: PortalContext = { viewer: "team", teamRole: "ADMIN", canWrite: true, agencyId: "a", userId: "u" };
    expect(await portalMayRunNow(me, "gbp")).toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });
  it("follows the agency's keys for an agency viewer", async () => {
    const me: PortalContext = { viewer: "agency", agencyRole: "OWNER", canWrite: true, agencyId: "a", userId: "u" };
    findUnique.mockResolvedValueOnce({ kind: "WHITE_LABEL", features: ["tool:gbp"] });
    expect(await portalMayRunNow(me, "gbp")).toBe(false);
    findUnique.mockResolvedValueOnce({ kind: "WHITE_LABEL", features: ["tool:gbp", "run:gbp"] });
    expect(await portalMayRunNow(me, "gbp")).toBe(true);
    expect(findUnique).toHaveBeenCalledWith({ where: { id: "a" }, select: { kind: true, features: true } });
  });
});
