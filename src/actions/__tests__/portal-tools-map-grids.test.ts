import { fakeToolDb } from "@/lib/tool-pages/__tests__/fake-content-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
let fake: ReturnType<typeof fakeToolDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return fake.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => fake.scoped(id) }));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
const portalMayRunNow = jest.fn();
jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  portalMayRunNow: (...a: unknown[]) => portalMayRunNow(...a),
}));
const getPortalMapGrids = jest.fn();
const getPortalMapGridLocations = jest.fn();
jest.mock("@/lib/portal/map-grids", () => ({
  getPortalMapGrids: (...a: unknown[]) => getPortalMapGrids(...a),
  getPortalMapGridLocations: (...a: unknown[]) => getPortalMapGridLocations(...a),
}));
const loadTeamGbpPicks = jest.fn();
jest.mock("@/lib/agencies/team-portal", () => ({ loadTeamGbpPicks: (...a: unknown[]) => loadTeamGbpPicks(...a) }));

import { getPortalMapGridsPage, getPortalMapGridsPanel } from "../portal-tools/map-grids";

const A = "agA";
const B = "agB";

function tables(): Record<string, Row[]> {
  return {
    agency: [
      { id: A, name: "Agency A", kind: "WHITE_LABEL", features: ["tool:map-grids"] },
      { id: B, name: "Agency B", kind: "WHITE_LABEL", features: ["tool:map-grids"] },
      { id: "agOff", name: "Off", kind: "WHITE_LABEL", features: [] },
    ],
    clientAccount: [
      { id: "cA1", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cA2", agencyId: A, businessName: "Cancelled", status: "CANCELLED" },
      { id: "cB1", agencyId: B, businessName: "Foxtrot", status: "ACTIVE" },
      { id: "cO1", agencyId: "agOff", businessName: "Offco", status: "ACTIVE" },
    ],
    mapGrid: [
      { id: "g1", clientAccountId: "cA1", label: "Main", active: true, nextRunAt: null, createdAt: new Date() },
      { id: "gB", clientAccountId: "cB1", label: "B grid", active: true, nextRunAt: null, createdAt: new Date() },
    ],
    mapGridRun: [],
  };
}

const agencyUser = (agencyId: string) => ({ viewer: "agency", agencyId, userId: "u1", canWrite: true });
const member = { viewer: "team", agencyId: A, userId: "m1", teamRole: "MEMBER", canWrite: false };

beforeEach(() => {
  fake = fakeToolDb(tables());
  portalAuth.mockReset();
  portalMayRunNow.mockReset().mockResolvedValue(true);
  getPortalMapGrids.mockReset().mockResolvedValue([{ gridId: "g1" }]);
  getPortalMapGridLocations.mockReset().mockResolvedValue([{ name: "loc", title: "Main", address: null, placeId: null }]);
  loadTeamGbpPicks.mockReset().mockResolvedValue([{ name: "loc", title: "Main", address: null, placeId: "p1" }]);
});

describe("getPortalMapGridsPage", () => {
  it("needs a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalMapGridsPage()).rejects.toThrow("Please sign in again.");
  });

  it("is refused when tool:map-grids is off for the agency", async () => {
    portalAuth.mockResolvedValue(agencyUser("agOff"));
    expect(await getPortalMapGridsPage()).toEqual({ featureOn: false });
  });

  it("defaults to Clients and never returns a To review tab or another agency's clients", async () => {
    portalAuth.mockResolvedValue(agencyUser(A));
    const r: any = await getPortalMapGridsPage("review");
    expect(r.tab).toBe("clients");
    expect(r.data.counts.review).toBeNull();
    expect(r.data.clients.items.map((c: Row) => c.businessName)).toEqual(["Alpha"]);
    expect(JSON.stringify(r)).not.toMatch(/Foxtrot|Cancelled/);
  });

  it("serves History on ?tab=history", async () => {
    portalAuth.mockResolvedValue(agencyUser(A));
    const r: any = await getPortalMapGridsPage("history", "1");
    expect(r.tab).toBe("history");
    expect(r.data.history.total).toBe(0);
  });

  it("a team MEMBER may read but cannot write or run now; an agency user follows the team's switch", async () => {
    portalAuth.mockResolvedValue(member);
    expect(await getPortalMapGridsPage()).toMatchObject({ featureOn: true, canWrite: false, canRunNow: false });
    portalAuth.mockResolvedValue(agencyUser(A));
    portalMayRunNow.mockResolvedValue(false);
    expect(await getPortalMapGridsPage()).toMatchObject({ canWrite: true, canRunNow: false });
    portalMayRunNow.mockResolvedValue(true);
    expect(await getPortalMapGridsPage()).toMatchObject({ canWrite: true, canRunNow: true });
  });
});

describe("getPortalMapGridsPanel", () => {
  it("returns the client's grids and its linked locations", async () => {
    portalAuth.mockResolvedValue(agencyUser(A));
    const r = await getPortalMapGridsPanel("cA1");
    expect(r?.grids).toEqual([{ gridId: "g1" }]);
    expect(getPortalMapGrids).toHaveBeenCalledWith(A, "cA1", { rawErrors: false });
    expect(getPortalMapGridLocations).toHaveBeenCalledWith(A, "cA1");
    expect(loadTeamGbpPicks).not.toHaveBeenCalled();
  });

  it("a team viewer gets the team picker and the stored scan error", async () => {
    portalAuth.mockResolvedValue(member);
    const r = await getPortalMapGridsPanel("cA1");
    expect(r?.locations[0].placeId).toBe("p1");
    expect(getPortalMapGrids).toHaveBeenCalledWith(A, "cA1", { rawErrors: true });
  });

  it("agency B's client, a cancelled client, a missing id and a bad input all give null", async () => {
    portalAuth.mockResolvedValue(agencyUser(A));
    for (const id of ["cB1", "cA2", "nope", ""]) expect(await getPortalMapGridsPanel(id)).toBeNull();
    expect(await getPortalMapGridsPanel(undefined as unknown as string)).toBeNull();
    expect(getPortalMapGrids).not.toHaveBeenCalled();
  });

  it("is null when the tool is off", async () => {
    portalAuth.mockResolvedValue(agencyUser("agOff"));
    expect(await getPortalMapGridsPanel("cO1")).toBeNull();
  });
});
