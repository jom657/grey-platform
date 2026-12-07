const checkClientLogins = jest.fn();
const findMany = jest.fn();
const itemFindMany = jest.fn();
const reportFindMany = jest.fn(async () => [] as { clientAccountId: string }[]);
const tenantDb = jest.fn(() => ({
  clientAccount: { findMany },
  clientAccessItem: { findMany: itemFindMany },
  clientMonthlyReport: { findMany: reportFindMany },
}));
const home = jest.fn();
const openLinks = jest.fn();
jest.mock("@/lib/client-access/links", () => ({ clientsWithOpenAccessLink: (...a: unknown[]) => openLinks(...a) }));
const offeredAccessItems = jest.fn<Promise<string[]>, [string]>(async () => ["GBP", "GSC", "GA", "ADS", "WORDPRESS"]);
jest.mock("@/lib/client-access/targets", () => ({ offeredAccessItems: (a: string) => offeredAccessItems(a) }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (...a: unknown[]) => (tenantDb as jest.Mock)(...a) }));
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: (...a: unknown[]) => checkClientLogins(...a) }));
jest.mock("@/lib/portal/analytics", () => ({ getPortalAnalyticsHome: (...a: unknown[]) => home(...a) }));

import { cellState, getAgencyBoard, nextReportDate } from "../board";

describe("nextReportDate", () => {
  it("picks the next occurrence, clamped to month end", () => {
    expect(nextReportDate(18, new Date("2026-12-04"))).toBe("2026-12-18");
    expect(nextReportDate(2, new Date("2026-12-04"))).toBe("2027-01-02");
    expect(nextReportDate(31, new Date("2027-02-10"))).toBe("2027-02-28");
    expect(nextReportDate(4, new Date("2026-12-04"))).toBe("2026-12-04");
    expect(nextReportDate(null, new Date())).toBeNull();
  });
});

describe("cellState", () => {
  it("maps inputs to states", () => {
    expect(cellState({ unused: true, hasActiveId: false, released: false, loginOk: null, service: "GOOGLE_GBP" })).toBe("not_used");
    expect(cellState({ unused: false, hasActiveId: false, released: false, loginOk: null, service: "GOOGLE_ADS" })).toBe("not_used");
    expect(cellState({ unused: false, hasActiveId: true, released: false, loginOk: false, service: "GOOGLE_GSC" })).toBe("connect_login");
    expect(cellState({ unused: false, hasActiveId: false, released: true, loginOk: null, service: "GOOGLE_GSC" })).toBe("pick_site");
    expect(cellState({ unused: false, hasActiveId: true, released: false, loginOk: true, service: "GOOGLE_GA" })).toBe("linked");
    expect(cellState({ unused: false, hasActiveId: false, released: false, loginOk: null, service: "GOOGLE_GA" })).toBe("not_linked");
  });
});

const src = (service: string, ids: { active: boolean; releasedAt: Date | null }[]) => ({ service, ids });
const live = [{ active: true, releasedAt: null }];
const client = (id: string, over: Record<string, unknown> = {}) => ({
  id, businessName: `Biz ${id}`, website: null, unusedServices: [], reportDay: null, dataSources: [], ...over,
});

describe("getAgencyBoard", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((i) => [i, { ok: true, kind: "AGENCY" }])));
    home.mockResolvedValue({ state: "ready", headlines: {} });
    itemFindMany.mockResolvedValue([]);
    openLinks.mockResolvedValue(new Set());
  });

  it("reads only the given agency, with one query and exactly 4 login checks for 20 clients", async () => {
    findMany.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) =>
        client(`c${i}`, { dataSources: ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"].map((s) => src(s, live)) }),
      ),
    );
    const board = await getAgencyBoard("agencyA");
    // One client query and one report-ready query, both for agency A only.
    expect(tenantDb).toHaveBeenCalledTimes(2);
    expect(tenantDb.mock.calls.every((c: unknown[]) => c[0] === "agencyA")).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(checkClientLogins).toHaveBeenCalledTimes(4);
    expect(checkClientLogins.mock.calls.map((c) => c[1]).sort()).toEqual(["GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GBP", "GOOGLE_GSC"]);
    expect(home).toHaveBeenCalledWith("agencyA", "30d");
    expect(board.rows).toHaveLength(20);
    expect(board.counts).toEqual({ full: 20, partial: 0, none: 0 });
    // Access: one item query for all clients and one link lookup, both for this agency only.
    expect(itemFindMany).toHaveBeenCalledTimes(1);
    expect(openLinks).toHaveBeenCalledTimes(1);
    expect(openLinks.mock.calls[0][0]).toBe("agencyA");
    expect(openLinks.mock.calls[0][1]).toHaveLength(20);
  });

  it("computes setup, needsYou order and the 5 item cap", async () => {
    const rows = [
      client("none1"),
      client("none2"),
      client("pick", { dataSources: [src("GOOGLE_GSC", [{ active: false, releasedAt: new Date() }])] }),
      client("broken", { dataSources: [src("GOOGLE_GBP", live), src("GOOGLE_GSC", live), src("GOOGLE_GA", live)] }),
      client("ok", { unusedServices: ["GOOGLE_GBP"], dataSources: [src("GOOGLE_GSC", live), src("GOOGLE_GA", live)], reportDay: 6 }),
      client("x1"), client("x2"), client("x3"),
    ];
    findMany.mockResolvedValue(rows);
    checkClientLogins.mockImplementation(async (ids: string[], service: string) =>
      new Map(ids.map((i) => [i, i === "broken" && service === "GOOGLE_GBP" ? { ok: false, code: "broken" } : { ok: true, kind: "AGENCY" }])),
    );
    home.mockResolvedValue({ state: "ready", headlines: { ok: { gscClicks: 42 } } });
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    const byId = Object.fromEntries(b.rows.map((r) => [r.clientAccountId, r]));
    expect(byId.ok.setup).toBe("full");
    expect(byId.ok.searchClicks30d).toBe(42);
    expect(byId.ok.nextReport).toBe("2026-12-06");
    expect(byId.broken.setup).toBe("partial");
    expect(byId.broken.cells.GOOGLE_GBP).toBe("connect_login");
    expect(byId.none1.setup).toBe("none");
    expect(b.reportsDue7d).toBe(1);
    const actions = b.needsYou.map((n) => n.action);
    expect(actions).toEqual(["connect_login", "pick_site", "link", "link", "link", "review_reports"]);
    expect(b.needsYou[0].text).toBe("Biz broken: its Business Profile login isn't working.");
    expect(b.needsYou[1].text).toBe("Biz pick: pick the Search Console site.");
    expect(b.needsYou[5].text).toBe("1 monthly report goes out this week.");
  });

  it("lists a partly linked client with what's left to link and the account to open", async () => {
    findMany.mockResolvedValue([client("p", { dataSources: [src("GOOGLE_GBP", live), src("GOOGLE_ADS", live)] })]);
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    expect(b.rows[0].setup).toBe("partial");
    expect(b.needsYou).toEqual([
      { clientAccountId: "p", service: "GOOGLE_GSC", action: "link", text: "Biz p: link Search Console and Analytics." },
    ]);
  });

  it("gives null clicks when analytics is unavailable or throws, and never breaks", async () => {
    findMany.mockResolvedValue([client("a")]);
    home.mockResolvedValue({ state: "unavailable" });
    expect((await getAgencyBoard("agencyA")).rows[0].searchClicks30d).toBeNull();
    home.mockRejectedValue(new Error("boom"));
    expect((await getAgencyBoard("agencyA")).rows[0].searchClicks30d).toBeNull();
  });
});

describe("getAgencyBoard access", () => {
  const item = (clientAccountId: string, item: string, state: string) => ({ clientAccountId, item, state });
  beforeEach(() => {
    jest.clearAllMocks();
    checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((i) => [i, { ok: true, kind: "AGENCY" }])));
    home.mockResolvedValue({ state: "ready", headlines: {} });
  });

  it("access summary counts DONE over offered, skipped excluded", async () => {
    findMany.mockResolvedValue([client("a"), client("b"), client("c")]);
    itemFindMany.mockResolvedValue([
      item("a", "GBP", "DONE"), item("a", "GSC", "DONE"), item("a", "GA", "WAITING"), item("a", "ADS", "SKIPPED"), item("a", "WORDPRESS", "OFF"),
      item("b", "GBP", "DONE"), item("b", "GSC", "SKIPPED"),
      item("c", "GBP", "WAITING"),
    ]);
    openLinks.mockResolvedValue(new Set(["a", "b", "c"]));
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    const byId = Object.fromEntries(b.rows.map((r) => [r.clientAccountId, r]));
    expect(byId.a.access).toEqual({ done: 2, offered: 3, state: "partial" });
    expect(byId.b.access).toEqual({ done: 1, offered: 1, state: "done" });
    expect(byId.c.access).toEqual({ done: 0, offered: 1, state: "none" });
    const where = itemFindMany.mock.calls[0][0].where;
    expect(where.clientAccountId).toEqual({ in: ["a", "b", "c"] });
  });

  it("rows for items the agency no longer offers aren't counted (one offered read per agency)", async () => {
    findMany.mockResolvedValue([client("a"), client("b")]);
    itemFindMany.mockResolvedValue([
      item("a", "GBP", "DONE"), item("a", "WORDPRESS", "WAITING"), item("a", "ADS", "NEEDS_PICK"),
      item("b", "WORDPRESS", "WAITING"),
    ]);
    openLinks.mockResolvedValue(new Set(["a", "b"]));
    offeredAccessItems.mockResolvedValueOnce(["GBP", "GSC", "GA"]);
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    expect(offeredAccessItems).toHaveBeenCalledTimes(1);
    expect(offeredAccessItems).toHaveBeenCalledWith("agencyA");
    const byId = Object.fromEntries(b.rows.map((r) => [r.clientAccountId, r]));
    expect(byId.a.access).toEqual({ done: 1, offered: 1, state: "done" });
    expect(byId.b.access).toEqual({ done: 0, offered: 0, state: "none" });
    expect(b.needsYou.some((n) => n.text.startsWith("Pick the property"))).toBe(false);
  });

  it('no link → state "no_link"', async () => {
    findMany.mockResolvedValue([client("a"), client("b")]);
    itemFindMany.mockResolvedValue([item("a", "GBP", "WAITING")]);
    openLinks.mockResolvedValue(new Set());
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    expect(b.rows[0].access).toEqual({ done: 0, offered: 1, state: "no_link" });
    expect(b.rows[1].access).toEqual({ done: 0, offered: 0, state: "no_link" });
  });

  it("INVITE_PENDING and NEEDS_PICK appear in Needs you", async () => {
    const all = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"].map((s) => src(s, live));
    findMany.mockResolvedValue([client("a", { dataSources: all }), client("b", { dataSources: all })]);
    itemFindMany.mockResolvedValue([item("a", "GBP", "INVITE_PENDING"), item("b", "GA", "NEEDS_PICK")]);
    openLinks.mockResolvedValue(new Set(["a", "b"]));
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    expect(b.needsYou).toEqual([
      expect.objectContaining({ clientAccountId: "a", action: "link", text: "Accept the Business Profile invite for Biz a" }),
      expect.objectContaining({ clientAccountId: "b", action: "link", text: "Pick the property for Biz b" }),
    ]);
  });
});

describe("getAgencyBoard access dedupe", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((i) => [i, { ok: true, kind: "AGENCY" }])));
    home.mockResolvedValue({ state: "ready", headlines: {} });
  });

  it("two NEEDS_PICK items on one client give one Needs you entry", async () => {
    const all = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"].map((s) => src(s, live));
    findMany.mockResolvedValue([client("a", { dataSources: all })]);
    itemFindMany.mockResolvedValue([
      { clientAccountId: "a", item: "GSC", state: "NEEDS_PICK" },
      { clientAccountId: "a", item: "GA", state: "NEEDS_PICK" },
    ]);
    openLinks.mockResolvedValue(new Set(["a"]));
    const b = await getAgencyBoard("agencyA", new Date("2026-12-04"));
    expect(b.needsYou.filter((n) => n.text === "Pick the property for Biz a")).toHaveLength(1);
    expect(b.needsYou).toHaveLength(1);
  });
});

describe("joinLabels", () => {
  it("joins with commas and a final and", () => {
    const { joinLabels } = jest.requireActual("../board") as typeof import("../board");
    expect(joinLabels([])).toBe("");
    expect(joinLabels(["GOOGLE_GSC"])).toBe("Search Console");
    expect(joinLabels(["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"])).toBe("Business Profile, Search Console and Analytics");
  });
});

describe("reportReady", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    checkClientLogins.mockImplementation(async (ids: string[]) => new Map(ids.map((i) => [i, { ok: true, kind: "AGENCY" }])));
    home.mockResolvedValue({ state: "ready", headlines: {} });
  });

  it("marks clients with last month's draft", async () => {
    findMany.mockResolvedValue([client("c1"), client("c2")]);
    reportFindMany.mockResolvedValueOnce([{ clientAccountId: "c2" }]);
    const board = await getAgencyBoard("agencyA", new Date("2026-12-06T00:00:00Z"));
    expect(reportFindMany).toHaveBeenCalledWith({
      where: { clientAccountId: { in: ["c1", "c2"] }, month: "2026-11", status: "DRAFT" },
      select: { clientAccountId: true },
    });
    expect(board.rows.map((r) => [r.clientAccountId, r.reportReady])).toEqual([
      ["c1", false],
      ["c2", true],
    ]);
  });

  it("a failed report read leaves every pill off", async () => {
    findMany.mockResolvedValue([client("c1")]);
    reportFindMany.mockRejectedValueOnce(new Error("db down"));
    expect((await getAgencyBoard("agencyA")).rows[0].reportReady).toBe(false);
  });
});
