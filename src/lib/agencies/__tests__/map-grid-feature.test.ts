jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    automation: { findMany: jest.fn(async () => []) },
    agency: { findUnique: jest.fn(), update: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/clients/sync-magnet", () => ({
  pushAgencyGbpIds: jest.fn(async () => {}),
  pullAgencyGbpIds: jest.fn(async () => {}),
}));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  DEFAULT_AGENCY_FEATURES,
  HOUSE_AGENCY_ID,
  MAP_GRID_FEATURE,
  NO_HOUSE_EXEMPTION,
} from "@/lib/agencies/constants";
import { agencyHasFeature, featureBlockFor, featureClientWhere } from "@/lib/agencies/features";
import { setAgencyFeatures } from "@/actions/agencies";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
  db.automation.findMany.mockResolvedValue([]);
});

describe("tool:map-grids", () => {
  it("exports the key and the no-exemption list", () => {
    expect(MAP_GRID_FEATURE).toBe("tool:map-grids");
    expect(NO_HOUSE_EXEMPTION).toEqual([MAP_GRID_FEATURE]);
  });

  it("is not exempt for the house agency", () => {
    expect(agencyHasFeature({ kind: "HOUSE", features: [] }, "tool:map-grids")).toBe(false);
    expect(agencyHasFeature({ kind: "HOUSE", features: ["tool:map-grids"] }, "tool:map-grids")).toBe(true);
    expect(agencyHasFeature({ kind: "HOUSE", features: [] }, "tool:gbp")).toBe(true);
    expect(agencyHasFeature({ kind: "WHITE_LABEL", features: [] }, "tool:map-grids")).toBe(false);
  });

  it("featureClientWhere needs the stored key for map grids only", () => {
    expect(featureClientWhere("tool:map-grids")).toEqual({
      agency: { features: { has: "tool:map-grids" } },
    });
    expect(featureClientWhere("tool:gbp")).toEqual({
      OR: [{ agency: { kind: "HOUSE" } }, { agency: { features: { has: "tool:gbp" } } }],
    });
  });

  it("featureBlockFor blocks a house client without the key", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "HOUSE", name: "House", features: [] } });
    expect(await featureBlockFor("c1", ["tool:map-grids"], "Map rank grids")).toEqual(expect.any(String));
    db.clientAccount.findUnique.mockResolvedValue({
      agency: { kind: "HOUSE", name: "House", features: ["tool:map-grids"] },
    });
    expect(await featureBlockFor("c1", ["tool:map-grids"], "Map rank grids")).toBeNull();
  });

  it("is not a default feature", () => {
    expect(DEFAULT_AGENCY_FEATURES as string[]).not.toContain("tool:map-grids");
  });

  it("setAgencyFeatures on the house changes only no-exemption keys", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:analytics"] });
    const r = await setAgencyFeatures(HOUSE_AGENCY_ID, ["tool:map-grids", "tool:lsa"]);
    expect(r).toEqual({ ok: true });
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:analytics", "tool:map-grids"]);
  });

  it("setAgencyFeatures on the house can remove map grids and keeps the rest", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:analytics", "tool:map-grids"] });
    await setAgencyFeatures(HOUSE_AGENCY_ID, []);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:analytics"]);
  });
});
