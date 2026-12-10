// The team's cross-agency tool overview (spec §6.5): one row per agency with the tool on, from the
// lib count readers, problems first, then most to review, then name; agencies with it off fold into
// a number. The switcher scope limits it to one agency.
/* eslint-disable @typescript-eslint/no-explicit-any */
const agencyFindMany = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agency: { findMany: (a: any) => agencyFindMany(a) } } }));
const gbpCounts = jest.fn();
const lsaCounts = jest.fn();
const contentCounts = jest.fn();
const seoFixesCounts = jest.fn();
const mapGridsCounts = jest.fn();
jest.mock("../gbp", () => ({ gbpCounts: (a: unknown) => gbpCounts(a) }));
jest.mock("../lsa", () => ({ lsaCounts: (a: unknown) => lsaCounts(a) }));
jest.mock("../content", () => ({ contentCounts: (a: unknown) => contentCounts(a) }));
jest.mock("../seo-fixes", () => ({ seoFixesCounts: (a: unknown) => seoFixesCounts(a) }));
jest.mock("../map-grids", () => ({ mapGridsCounts: (a: unknown) => mapGridsCounts(a) }));

import { loadToolOverview, isOverviewTool, sortOverviewRows } from "../overview";
import { toolPageHref } from "../types";

const A = "agA";
const B = "agB";
const C = "agC";

type Ag = { id: string; name: string; features: string[] };
const agencies: Ag[] = [
  { id: A, name: "Agency Designs", features: ["tool:gbp", "tool:content"] },
  { id: B, name: "Glos Digital", features: ["tool:gbp"] },
  { id: C, name: "Zeta Media", features: ["tool:gbp"] },
  ...Array.from({ length: 6 }, (_, i) => ({ id: `off${i}`, name: `Off ${i}`, features: ["tool:content"] })),
];

beforeEach(() => {
  jest.clearAllMocks();
  agencyFindMany.mockImplementation(async ({ where }: { where?: { id?: string } } = {}) =>
    agencies.filter((a) => !where?.id || a.id === where.id),
  );
  gbpCounts.mockImplementation(async (ids: string[] | "all") =>
    [
      { agencyId: A, on: 3, setup: 1, problem: 0, review: 4 },
      { agencyId: B, on: 0, setup: 4, problem: 1, review: 0 },
      { agencyId: C, on: 2, setup: 0, problem: 0, review: 4 },
    ].filter((c) => ids === "all" || ids.includes(c.agencyId)),
  );
});

describe("loadToolOverview", () => {
  it("one row per agency with the tool on, problems first, off agencies folded", async () => {
    expect(await loadToolOverview("gbp", null)).toEqual({
      rows: [
        { agencyId: B, name: "Glos Digital", on: 0, setup: 4, problem: 1, review: 0 },
        { agencyId: A, name: "Agency Designs", on: 3, setup: 1, problem: 0, review: 4 },
        { agencyId: C, name: "Zeta Media", on: 2, setup: 0, problem: 0, review: 4 },
      ],
      off: 6,
    });
    expect(gbpCounts).toHaveBeenCalledWith("all");
  });

  it("the switcher scope limits it to one agency", async () => {
    expect(await loadToolOverview("gbp", A)).toEqual({
      rows: [{ agencyId: A, name: "Agency Designs", on: 3, setup: 1, problem: 0, review: 4 }],
      off: 0,
    });
    expect(gbpCounts).toHaveBeenCalledWith([A]);
    expect(agencyFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: A } }));
  });

  it("a scoped agency with the tool off has no row and counts as off", async () => {
    expect(await loadToolOverview("gbp", "off0")).toEqual({ rows: [], off: 1 });
    expect(gbpCounts).not.toHaveBeenCalled();
  });

  it("uses each tool's own reader and feature", async () => {
    contentCounts.mockResolvedValue([{ agencyId: A, on: 1, setup: 0, problem: 0, review: 0 }]);
    const res = await loadToolOverview("content", null);
    expect(res.rows.map((r) => r.agencyId)).toEqual([A]);
    // Six off-agencies have content on too: content rows come only from the reader's own answer.
    expect(res.off).toBe(2);
    expect(contentCounts).toHaveBeenCalledWith("all");
    expect(gbpCounts).not.toHaveBeenCalled();

    lsaCounts.mockResolvedValue([]);
    seoFixesCounts.mockResolvedValue([]);
    expect(await loadToolOverview("lsa", null)).toEqual({ rows: [], off: agencies.length });
    expect(await loadToolOverview("seo-fixes", null)).toEqual({ rows: [], off: agencies.length });
  });
});

describe("helpers", () => {
  it("sorts problem > 0 first, then review desc, then name", () => {
    const r = (name: string, problem: number, review: number) => ({ agencyId: name, name, on: 0, setup: 0, problem, review });
    expect(sortOverviewRows([r("b", 0, 1), r("a", 0, 1), r("c", 0, 9), r("d", 2, 0), r("e", 1, 5)]).map((x) => x.name)).toEqual([
      "e", "d", "c", "a", "b",
    ]);
  });
  it("knows the overview tools", () => {
    expect(["gbp", "lsa", "content", "seo-fixes", "map-grids"].every(isOverviewTool)).toBe(true);
    expect(isOverviewTool("photos")).toBe(false);
    expect(isOverviewTool("__proto__")).toBe(false);
  });
});

describe("toolPageHref", () => {
  it("opens the agency's portal tool page when the agency is known, else the team overview", () => {
    expect(toolPageHref("agA", "content")).toBe("/admin/agencies/agA/tools/content");
    expect(toolPageHref("a b", "gbp")).toBe("/admin/agencies/a%20b/tools/gbp");
    expect(toolPageHref(null, "seo-fixes")).toBe("/tools/seo-fixes");
  });
});
