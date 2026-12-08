const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
const clientFindFirst = jest.fn();
const gridFindFirst = jest.fn();
const tenant = { clientAccount: { findFirst: clientFindFirst }, mapGrid: { findFirst: gridFindFirst } };
const tenantDb = jest.fn<typeof tenant, [string]>(() => tenant);
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
const agencyHasMapGrids = jest.fn();
jest.mock("@/lib/map-grids/feature", () => ({ agencyHasMapGrids }));
const getPortalMapGrids = jest.fn();
jest.mock("@/lib/portal/map-grids", () => ({ getPortalMapGrids }));
const saveMapGrid = jest.fn();
const setMapGridActive = jest.fn();
const deleteMapGrid = jest.fn();
jest.mock("@/lib/map-grids/manage", () => ({
  ...jest.requireActual("@/lib/map-grids/manage"),
  saveMapGrid,
  setMapGridActive,
  deleteMapGrid,
}));
const startMapGridRun = jest.fn();
const executeMapGridRun = jest.fn();
jest.mock("@/lib/map-grids/runner", () => ({ startMapGridRun, executeMapGridRun }));
const isConfigured = jest.fn();
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: isConfigured }));
const locateBusiness = jest.fn();
jest.mock("@/lib/dataforseo/maps", () => ({ locateBusiness }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const after = jest.fn();
jest.mock("next/server", () => ({ after }));

import {
  deletePortalMapGrid,
  getPortalClientMapGrids,
  locatePortalMapGridBusiness,
  runPortalMapGridNow,
  savePortalMapGrid,
  setPortalMapGridActive,
} from "../portal-map-grids";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { LOCATE_HOURLY_CAP, resetLocateLimitForTests, takeLocateSlot } from "@/lib/map-grids/locate-limit";

const input = {
  label: "Main", businessName: "Acme", address: null, placeId: "p1", cid: null,
  centerLat: 30, centerLng: -97, gridSize: 7 as const, radiusMiles: 3, keywords: ["plumber"],
};
const staffB = { userId: "uB", agencyId: "B", agencyRole: "OWNER", viewer: "agency", canWrite: true };

beforeEach(() => {
  jest.resetAllMocks();
  resetLocateLimitForTests();
  tenantDb.mockImplementation(() => tenant);
  portalAuth.mockResolvedValue(staffB);
  clientFindFirst.mockResolvedValue({ id: "cB" });
  agencyHasMapGrids.mockResolvedValue(true);
  isConfigured.mockReturnValue(true);
});

const writes: [string, () => Promise<unknown>][] = [
  ["locate", () => locatePortalMapGridBusiness("cB", { query: "x" })],
  ["save", () => savePortalMapGrid("cB", input)],
  ["setActive", () => setPortalMapGridActive("cB", "g1", false)],
  ["delete", () => deletePortalMapGrid("cB", "g1")],
  ["run", () => runPortalMapGridNow("cB", "g1")],
];

describe.each(writes)("%s", (_n, fn) => {
  it("is read-only for a team MEMBER", async () => {
    portalAuth.mockResolvedValue({ agencyId: "B", viewer: "team", userId: "admin", teamRole: "MEMBER", canWrite: false });
    await expect(fn()).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    expect(tenantDb).not.toHaveBeenCalled();
    expect(startMapGridRun).not.toHaveBeenCalled();
  });

  it("another agency's client id is not found and touches nothing", async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Client not found" });
    expect(tenantDb).toHaveBeenCalledWith("B");
    expect(startMapGridRun).not.toHaveBeenCalled();
    expect(saveMapGrid).not.toHaveBeenCalled();
    expect(deleteMapGrid).not.toHaveBeenCalled();
    expect(setMapGridActive).not.toHaveBeenCalled();
  });

  it("is refused when the feature is off", async () => {
    agencyHasMapGrids.mockResolvedValue(false);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Map rank grids aren't turned on for this agency" });
    expect(startMapGridRun).not.toHaveBeenCalled();
    expect(saveMapGrid).not.toHaveBeenCalled();
  });
});

it("save: happy path calls saveMapGrid with tenantDb('B')", async () => {
  saveMapGrid.mockResolvedValue({ ok: true, gridId: "g1" });
  await expect(savePortalMapGrid("cB", input, "g1")).resolves.toEqual({ ok: true, gridId: "g1" });
  expect(saveMapGrid).toHaveBeenCalledWith(tenant, "cB", expect.objectContaining({ keywords: ["plumber"] }), "uB", "g1");
  expect(tenantDb).toHaveBeenCalledWith("B");
});

it("save: invalid input never reaches saveMapGrid", async () => {
  const r = await savePortalMapGrid("cB", { ...input, gridSize: 9 } as never);
  expect(r.ok).toBe(false);
  expect(saveMapGrid).not.toHaveBeenCalled();
});

it("set active and delete go through tenantDb('B')", async () => {
  setMapGridActive.mockResolvedValue({ ok: true });
  deleteMapGrid.mockResolvedValue({ ok: true });
  await setPortalMapGridActive("cB", "g1", false);
  await deletePortalMapGrid("cB", "g1");
  expect(setMapGridActive).toHaveBeenCalledWith(tenant, "cB", "g1", false);
  expect(deleteMapGrid).toHaveBeenCalledWith(tenant, "cB", "g1");
});

describe("run now", () => {
  it("agency B can't run agency A's grid id: not found, no startMapGridRun", async () => {
    gridFindFirst.mockResolvedValue(null);
    await expect(runPortalMapGridNow("cB", "gridOfA")).resolves.toEqual({ ok: false, error: "Grid not found" });
    expect(startMapGridRun).not.toHaveBeenCalled();
  });

  it("returns the start error unchanged and schedules nothing", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    startMapGridRun.mockResolvedValue({ ok: false, error: "A scan is already running" });
    await expect(runPortalMapGridNow("cB", "g1")).resolves.toEqual({ ok: false, error: "A scan is already running" });
    expect(after).not.toHaveBeenCalled();
  });

  it("starts and schedules the scan after the response", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    startMapGridRun.mockResolvedValue({ ok: true, runId: "r1" });
    await expect(runPortalMapGridNow("cB", "g1")).resolves.toEqual({ ok: true });
    expect(startMapGridRun).toHaveBeenCalledWith("g1", "uB");
    await after.mock.calls[0][0]();
    expect(executeMapGridRun).toHaveBeenCalledWith("r1");
  });
});

describe("locate", () => {
  it("refuses when scans aren't set up", async () => {
    isConfigured.mockReturnValue(false);
    await expect(locatePortalMapGridBusiness("cB", { query: "Acme Austin" })).resolves.toEqual({
      ok: false,
      error: "Map grid scans aren't set up on this server",
    });
  });

  it.each([[{}], [{ query: "ab" }], [{ query: "x".repeat(201) }]])("bad input %j never reaches locateBusiness", async (bad) => {
    const r = await locatePortalMapGridBusiness("cB", bad);
    expect(r.ok).toBe(false);
    expect(locateBusiness).not.toHaveBeenCalled();
  });

  it("finds a business or says none found", async () => {
    const business = { title: "Acme", address: null, lat: 1, lng: 2, placeId: null, cid: null };
    locateBusiness.mockResolvedValueOnce(business).mockResolvedValueOnce(null);
    await expect(locatePortalMapGridBusiness("cB", { query: "Acme" })).resolves.toEqual({ ok: true, business });
    await expect(locatePortalMapGridBusiness("cB", { query: "none" })).resolves.toEqual({ ok: false, error: "No business found" });
  });

  it("shares the client's hourly cap with the team page and refuses past it", async () => {
    for (let i = 0; i < LOCATE_HOURLY_CAP; i++) takeLocateSlot("cB");
    const r = await locatePortalMapGridBusiness("cB", { query: "Acme" });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/^Too many business searches for this client/) });
    expect(locateBusiness).not.toHaveBeenCalled();
  });
});

describe("getPortalClientMapGrids", () => {
  it("reads for the session's agency; a team viewer gets the raw scan errors", async () => {
    portalAuth.mockResolvedValue({ agencyId: "B", viewer: "team", userId: "admin", teamRole: "MEMBER", canWrite: false });
    getPortalMapGrids.mockResolvedValue([]);
    await expect(getPortalClientMapGrids("cB")).resolves.toEqual([]);
    expect(getPortalMapGrids).toHaveBeenCalledWith("B", "cB", { rawErrors: true });
  });

  it("agency staff get the neutral scan errors", async () => {
    portalAuth.mockResolvedValue({ agencyId: "B", viewer: "agency", userId: "u1", agencyRole: "STAFF", canWrite: true });
    getPortalMapGrids.mockResolvedValue([]);
    await getPortalClientMapGrids("cB");
    expect(getPortalMapGrids).toHaveBeenCalledWith("B", "cB", { rawErrors: false });
  });

  it("needs a session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalClientMapGrids("cB")).rejects.toThrow("Please sign in again.");
  });
});
