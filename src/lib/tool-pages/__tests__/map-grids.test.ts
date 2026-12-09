import { fakeToolDb } from "./fake-content-db";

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

import { loadMapGridsPage, mapGridsCounts } from "../map-grids";
import { PAGE_SIZE } from "../types";

const A = "agA";
const B = "agB";
const GREY = "info@team.marketing";
const RAW = "DataForSEO 40501 quota exceeded at https://api.dataforseo.com/v3/serp";
const day = (n: number) => new Date(Date.UTC(2026, 10, n, 12));

const grid = (id: string, clientAccountId: string, over: Row = {}): Row => ({
  id, clientAccountId, label: `Grid ${id}`, active: true, nextRunAt: null, address: GREY, createdAt: day(1), ...over,
});
const run = (id: string, gridId: string, status: string, ranAt: Date, over: Row = {}): Row => ({
  id, gridId, source: "PLATFORM", status, ranAt, error: null, points: [[1, 2]], competitors: [{ title: "Rival" }], ...over,
});

function tables(): Record<string, Row[]> {
  return {
    agency: [
      { id: A, name: "Agency A", features: ["tool:map-grids"] },
      { id: B, name: "Agency B", features: ["tool:map-grids"] },
      { id: "agC", name: "Off Agency", features: [] },
    ],
    clientAccount: [
      { id: "cA1", agencyId: A, businessName: "Alpha", status: "ACTIVE" }, // two grids, ok
      { id: "cA2", agencyId: A, businessName: "Bravo", status: "ACTIVE" }, // latest scan FAILED
      { id: "cA3", agencyId: A, businessName: "Charlie", status: "ACTIVE" }, // no grid
      { id: "cA4", agencyId: A, businessName: "Delta", status: "CANCELLED" }, // cancelled with a grid
      { id: "cA5", agencyId: A, businessName: "Echo", status: "ACTIVE" }, // only a paused grid
      { id: "cB1", agencyId: B, businessName: "Foxtrot", status: "ACTIVE" },
      { id: "cC1", agencyId: "agC", businessName: "Golf", status: "ACTIVE" },
    ],
    mapGrid: [
      grid("g1", "cA1", { nextRunAt: day(20) }),
      grid("g2", "cA1", { nextRunAt: day(15) }),
      grid("g3", "cA2", { nextRunAt: day(25) }),
      grid("g4", "cA4"),
      grid("g5", "cA5", { active: false, nextRunAt: day(9) }),
      grid("gB", "cB1"),
      grid("gC", "cC1"),
    ],
    mapGridRun: [
      run("r1", "g1", "DONE", day(5)),
      run("r2", "g2", "DONE", day(8)),
      run("r3", "g3", "DONE", day(3)),
      run("r4", "g3", "FAILED", day(6), { error: RAW }),
      run("r5", "g4", "DONE", day(7)),
      run("rRun", "g1", "RUNNING", day(10)),
      run("rSeo", "g1", "DONE", day(11), { source: "SEO_UTILS" }),
      run("rB", "gB", "FAILED", day(9), { error: "B secret error" }),
      run("rC", "gC", "DONE", day(9)),
    ],
  };
}

beforeEach(() => {
  fake = fakeToolDb(tables());
});

describe("loadMapGridsPage: Clients", () => {
  it("lists only the agency's ACTIVE clients, problem and setup rows first", async () => {
    const d = await loadMapGridsPage(A, "clients", 1, { rawErrors: false });
    expect(d.counts).toEqual({ review: null, clients: 4, history: 4 });
    const rows = d.clients!.items;
    expect(rows.map((r) => [r.businessName, r.status])).toEqual([
      ["Bravo", "problem"],
      ["Charlie", "setup"],
      ["Alpha", "on"],
      ["Echo", "off"],
    ]);
    // Agency B's, the cancelled client's and the other agency's rows never show.
    expect(JSON.stringify(d)).not.toMatch(/Foxtrot|Delta|Golf|gB|B secret/);
  });

  it("setup row has no grids; mode says how many grids otherwise", async () => {
    const rows = (await loadMapGridsPage(A, "clients", 1, { rawErrors: false })).clients!.items;
    const by = Object.fromEntries(rows.map((r) => [r.businessName, r]));
    expect(by.Charlie).toMatchObject({ status: "setup", last: null, next: null, mode: "No grids yet" });
    expect(by.Alpha.mode).toBe("2 grids");
    expect(by.Bravo.mode).toBe("1 grid");
  });

  it("last is the newest finished scan and next the earliest next run (a running scan or an imported snapshot does not count)", async () => {
    const by = Object.fromEntries((await loadMapGridsPage(A, "clients", 1, { rawErrors: false })).clients!.items.map((r) => [r.businessName, r]));
    expect(by.Alpha.last).toBe(day(8).toISOString());
    expect(by.Alpha.next).toBe(day(15).toISOString());
    // A paused grid is off and has no next run.
    expect(by.Echo.next).toBeNull();
  });

  it("a FAILED latest scan on an active grid is a problem, sorted first", async () => {
    const rows = (await loadMapGridsPage(A, "clients", 1, { rawErrors: false })).clients!.items;
    expect(rows[0]).toMatchObject({ businessName: "Bravo", status: "problem", last: day(6).toISOString() });
  });

  it("a failed scan that a later scan fixed is not a problem", async () => {
    const t = tables();
    t.mapGridRun.push(run("r6", "g3", "DONE", day(12)));
    fake = fakeToolDb(t);
    const rows = (await loadMapGridsPage(A, "clients", 1, { rawErrors: false })).clients!.items;
    expect(rows.find((r) => r.businessName === "Bravo")!.status).toBe("on");
  });

  it("no raw error and no grey address reach an agency user; the team gets the stored error", async () => {
    const agency = JSON.stringify(await loadMapGridsPage(A, "clients", 1, { rawErrors: false }));
    expect(agency).not.toContain("DataForSEO");
    expect(agency).not.toContain("dataforseo");
    expect(agency).not.toContain(GREY);
    expect(agency).not.toContain("points");
    const team = await loadMapGridsPage(A, "clients", 1, { rawErrors: true });
    expect(team.clients!.items[0].problem).toContain("DataForSEO");
  });

  it("batches its reads (no query per client)", async () => {
    await loadMapGridsPage(A, "clients", 1, { rawErrors: false });
    const db = fake.scoped(A) as any;
    expect(db.clientAccount.findMany).toHaveBeenCalledTimes(1);
    expect(db.mapGrid.findMany).toHaveBeenCalledTimes(1);
    expect(db.mapGridRun.findMany).toHaveBeenCalledTimes(1);
  });

  it("pages clients at 50 and clamps the page", async () => {
    const t = tables();
    for (let i = 0; i < 60; i++) t.clientAccount.push({ id: `x${i}`, agencyId: A, businessName: `Zed ${String(i).padStart(2, "0")}`, status: "ACTIVE" });
    fake = fakeToolDb(t);
    const p2 = (await loadMapGridsPage(A, "clients", 2, { rawErrors: false })).clients!;
    expect([p2.page, p2.pages, p2.total, p2.items.length]).toEqual([2, 2, 64, 64 - PAGE_SIZE]);
    expect((await loadMapGridsPage(A, "clients", 9, { rawErrors: false })).clients!.page).toBe(2);
  });
});

describe("loadMapGridsPage: History", () => {
  it("lists DONE and FAILED platform scans of active clients, newest first, with plain errors", async () => {
    const d = await loadMapGridsPage(A, "history", 1, { rawErrors: false });
    expect(d.clients).toBeUndefined();
    // r5 belongs to a cancelled client, rRun is running and rSeo is an imported snapshot.
    expect(d.history!.items.map((r) => [r.runId, r.status])).toEqual([
      ["r2", "DONE"], ["r4", "FAILED"], ["r1", "DONE"], ["r3", "DONE"],
    ]);
    expect(d.history!.total).toBe(4);
    const failed = d.history!.items.find((r) => r.runId === "r4")!;
    expect(failed.error).toBe("The last scan didn't finish. We'll try again.");
    expect(failed).toMatchObject({ businessName: "Bravo", gridLabel: "Grid g3" });
    const json = JSON.stringify(d);
    expect(json).not.toMatch(/DataForSEO|Foxtrot|Delta|rRun|rSeo|rB|rC|points/);
    expect(json).not.toContain(GREY);
  });

  it("the team sees the stored error", async () => {
    const d = await loadMapGridsPage(A, "history", 1, { rawErrors: true });
    expect(d.history!.items.find((r) => r.runId === "r4")!.error).toBe(RAW);
  });

  it("is empty for an agency with no grids", async () => {
    const t = tables();
    t.clientAccount.push({ id: "cA9", agencyId: "agE", businessName: "Lonely", status: "ACTIVE" });
    fake = fakeToolDb(t);
    const d = await loadMapGridsPage("agE", "history", 1, { rawErrors: false });
    expect(d.history).toEqual({ items: [], page: 1, pages: 1, total: 0 });
  });

  it("pages history at 50, newest first", async () => {
    const t = tables();
    for (let i = 0; i < 55; i++) t.mapGridRun.push(run(`h${i}`, "g1", "DONE", new Date(Date.UTC(2026, 0, 1, 0, i))));
    fake = fakeToolDb(t);
    const p1 = (await loadMapGridsPage(A, "history", 1, { rawErrors: false })).history!;
    const p2 = (await loadMapGridsPage(A, "history", 2, { rawErrors: false })).history!;
    expect([p1.items.length, p1.pages, p1.total, p2.items.length, p2.page]).toEqual([50, 2, 59, 9, 2]);
    expect(p1.items[0].runId).toBe("r2");
    expect(p2.items.map((r) => r.runId)).not.toContain("r2");
  });
});

describe("mapGridsCounts", () => {
  it("counts per agency with the feature on, review always 0, off and cancelled left out", async () => {
    const out = await mapGridsCounts("all");
    expect(out).toEqual([
      { agencyId: A, on: 1, setup: 1, problem: 1, review: 0 },
      { agencyId: B, on: 0, setup: 0, problem: 1, review: 0 },
    ]);
  });

  it("takes a list of agency ids and skips an agency without the feature", async () => {
    expect(await mapGridsCounts([B])).toEqual([{ agencyId: B, on: 0, setup: 0, problem: 1, review: 0 }]);
    expect(await mapGridsCounts(["agC"])).toEqual([]);
    expect(await mapGridsCounts([])).toEqual([]);
  });
});
