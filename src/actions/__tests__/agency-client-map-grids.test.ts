const requireAdminOrManager = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager }));
const teamMayConnectReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin }));
const clientFindFirst = jest.fn();
const gridFindFirst = jest.fn();
const prismaMock = { clientAccount: { findFirst: clientFindFirst }, mapGrid: { findFirst: gridFindFirst } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
const agencyHasMapGrids = jest.fn();
jest.mock("@/lib/map-grids/feature", () => ({ agencyHasMapGrids }));
const listClientMapGrids = jest.fn();
jest.mock("@/lib/map-grids/read", () => ({ listClientMapGrids }));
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
  deleteAgencyClientMapGrid,
  getAgencyClientMapGrids,
  locateAgencyClientMapGridBusiness,
  runAgencyClientMapGridNow,
  saveAgencyClientMapGrid,
  setAgencyClientMapGridActive,
} from "../agency-client-map-grids";
import { resetLocateLimitForTests } from "@/lib/map-grids/locate-limit";

const input = {
  label: "Main", businessName: "Acme", address: null, placeId: "p1", cid: null,
  centerLat: 30, centerLng: -97, gridSize: 7 as const, radiusMiles: 3, keywords: ["plumber"],
};

beforeEach(() => {
  jest.resetAllMocks();
  resetLocateLimitForTests();
  requireAdminOrManager.mockResolvedValue({ userId: "u1" });
  teamMayConnectReportingLogin.mockResolvedValue(true);
  clientFindFirst.mockResolvedValue({ id: "cB" });
  agencyHasMapGrids.mockResolvedValue(true);
  isConfigured.mockReturnValue(true);
});

const writes: [string, () => Promise<unknown>][] = [
  ["locate", () => locateAgencyClientMapGridBusiness("B", "cB", { query: "x" })],
  ["save", () => saveAgencyClientMapGrid("B", "cB", input)],
  ["setActive", () => setAgencyClientMapGridActive("B", "cB", "g1", false)],
  ["delete", () => deleteAgencyClientMapGrid("B", "cB", "g1")],
  ["run", () => runAgencyClientMapGridNow("B", "cB", "g1")],
];

function nothingWritten() {
  expect(saveMapGrid).not.toHaveBeenCalled();
  expect(setMapGridActive).not.toHaveBeenCalled();
  expect(deleteMapGrid).not.toHaveBeenCalled();
  expect(startMapGridRun).not.toHaveBeenCalled();
  expect(locateBusiness).not.toHaveBeenCalled();
}

describe.each(writes)("%s", (_n, fn) => {
  it("a team MEMBER is read-only", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Only admins and managers can change this" });
    nothingWritten();
  });

  it("a client of another agency is not found", async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Client not found" });
    expect(clientFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cB", agencyId: "B" } }));
    nothingWritten();
  });

  it("is refused when the agency has map grids off", async () => {
    agencyHasMapGrids.mockResolvedValue(false);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Map rank grids aren't turned on for this agency" });
    expect(agencyHasMapGrids).toHaveBeenCalledWith("B");
    nothingWritten();
  });
});

describe("read", () => {
  it("another agency's client gives null", async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(getAgencyClientMapGrids("A", "cB")).resolves.toBeNull();
    expect(listClientMapGrids).not.toHaveBeenCalled();
  });

  it("feature off gives []", async () => {
    agencyHasMapGrids.mockResolvedValue(false);
    await expect(getAgencyClientMapGrids("B", "cB")).resolves.toEqual([]);
    expect(listClientMapGrids).not.toHaveBeenCalled();
  });

  it("lists with competitors and raw errors", async () => {
    listClientMapGrids.mockResolvedValue([{ id: "g1" }]);
    await expect(getAgencyClientMapGrids("B", "cB")).resolves.toEqual([{ id: "g1" }]);
    expect(listClientMapGrids).toHaveBeenCalledWith("cB", { includeCompetitors: true, rawErrors: true });
  });
});

it("save: happy path passes the user and grid id", async () => {
  saveMapGrid.mockResolvedValue({ ok: true, gridId: "g1" });
  await expect(saveAgencyClientMapGrid("B", "cB", input, "g1")).resolves.toEqual({ ok: true, gridId: "g1" });
  expect(saveMapGrid).toHaveBeenCalledWith(prismaMock, "cB", expect.objectContaining({ keywords: ["plumber"] }), "u1", "g1");
});

it("save: invalid input never reaches saveMapGrid", async () => {
  const r = await saveAgencyClientMapGrid("B", "cB", { ...input, gridSize: 9 } as never);
  expect(r.ok).toBe(false);
  expect(saveMapGrid).not.toHaveBeenCalled();
});

it("locate: refused when scans aren't configured", async () => {
  isConfigured.mockReturnValue(false);
  await expect(locateAgencyClientMapGridBusiness("B", "cB", { query: "Acme Plumbing Austin" })).resolves.toEqual({
    ok: false,
    error: "Map grid scans aren't set up on this server",
  });
  expect(locateBusiness).not.toHaveBeenCalled();
});

describe("run now", () => {
  it("a grid of another client is not found", async () => {
    gridFindFirst.mockResolvedValue(null);
    await expect(runAgencyClientMapGridNow("B", "cB", "gOther")).resolves.toEqual({ ok: false, error: "Grid not found" });
    expect(gridFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "gOther", clientAccountId: "cB" } }));
    expect(startMapGridRun).not.toHaveBeenCalled();
  });

  it("starts the run and executes it after the response", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    startMapGridRun.mockResolvedValue({ ok: true, runId: "r1" });
    await expect(runAgencyClientMapGridNow("B", "cB", "g1")).resolves.toEqual({ ok: true });
    expect(startMapGridRun).toHaveBeenCalledWith("g1", "u1");
    expect(after).toHaveBeenCalledTimes(1);
    (after.mock.calls[0][0] as () => void)();
    expect(executeMapGridRun).toHaveBeenCalledWith("r1");
  });
});
