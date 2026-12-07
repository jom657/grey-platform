/**
 * @jest-environment node
 */
// The team's client page in two tabs: focus opens Setup, the starting tab follows setup.
import type { ReactElement } from "react";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(), portalAuth: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u1" })) }));
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin: jest.fn(async () => true) }));
const ROWS = [
  { id: "a1", agencyId: "agA", businessName: "A Plumbing", website: "a.com", reportDay: 5, createdAt: new Date("2026-09-15T00:00:00Z"), agency: { name: "Agency A" } },
];
jest.mock("@/lib/prisma", () => ({
  prisma: {
    clientAccount: {
      findFirst: async ({ where }: { where: { id: string; agencyId: string } }) =>
        ROWS.find((r) => r.id === where.id && r.agencyId === where.agencyId) ?? null,
    },
  },
}));
const linkedIds = jest.fn(async () => 0);
jest.mock("@/lib/agency-workspace/client-setup", () => ({
  ...jest.requireActual("@/lib/agency-workspace/client-setup"),
  countLinkedIds: (...a: unknown[]) => (linkedIds as unknown as (...x: unknown[]) => Promise<number>)(...a),
}));
const goalsMock = jest.fn(async () => null as null | { goal: string });
jest.mock("@/lib/reports/goals", () => ({ getGoals: (...a: unknown[]) => (goalsMock as unknown as (...x: unknown[]) => unknown)(...a) }));
const linkRows = jest.fn(() => [] as unknown[]);
const currentLink = jest.fn(async () => null as null | { id: string; url: string; createdAt: Date });
jest.mock("@/lib/reports/links", () => ({
  listReportLinks: jest.fn(async () => []),
  currentReportLink: (...a: unknown[]) => (currentLink as unknown as (...x: unknown[]) => unknown)(...a),
  toLinkRows: () => linkRows(),
}));
const reportTab = { month: "2026-11", months: [], row: null, preview: null, defaultPeriod: { start: "2026-11-01", end: "2026-11-30" } };
const loadReportTab = jest.fn(async () => reportTab);
const reportReady = jest.fn(async () => false);
jest.mock("@/lib/reports/monthly/tab-data", () => ({
  loadReportTab: (...a: unknown[]) => (loadReportTab as unknown as (...x: unknown[]) => unknown)(...a),
  reportReadyFor: (...a: unknown[]) => (reportReady as unknown as (...x: unknown[]) => unknown)(...a),
}));
jest.mock("@/lib/reports/work-panel-data", () => ({
  loadWorkPanelData: jest.fn(async () => ({ month: "2026-12", current: "2026-12", previous: "2026-11", dateRange: {}, items: [], more: 0, manual: [], plan: null })),
}));

import AgencyClientPage from "@/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page";

function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}
const render = async (sp: Record<string, string> = {}, clientId = "a1", agencyId = "agA") =>
  componentNames(await AgencyClientPage({ params: Promise.resolve({ agencyId, clientId }), searchParams: Promise.resolve(sp) }));

function allDone() {
  linkedIds.mockResolvedValue(2);
  goalsMock.mockResolvedValue({ goal: "More calls" });
  linkRows.mockReturnValue([{ revokedAt: null, expired: false }]);
}

beforeEach(() => {
  jest.clearAllMocks();
  currentLink.mockResolvedValue(null);
  linkedIds.mockResolvedValue(0);
  goalsMock.mockResolvedValue(null);
  linkRows.mockReturnValue([]);
});

it("?focus=report-day opens Setup even with every step done", async () => {
  allDone();
  const names = await render({ focus: "report-day" });
  expect(names).toContain("ReportDayCard");
  expect(names).toContain("DataSourcesCard");
  expect(names).not.toContain("ClientWorkPanel");
});

it("an explicit tab beats focus", async () => {
  const names = await render({ focus: "report-day", tab: "this-month" });
  expect(names).toContain("ClientWorkPanel");
});

it("opens on Setup while a step is open", async () => {
  const names = await render();
  expect(names).toContain("ClientGoalsCard");
  expect(names).toContain("ReportLinkPanel");
  expect(names).not.toContain("ClientWorkPanel");
});

it("opens on This month when every step is done", async () => {
  allDone();
  const names = await render();
  expect(names).toContain("ClientWorkPanel");
  expect(names).not.toContain("ReportNotes");
  expect(names).not.toContain("ClientGoalsCard");
  expect(names).toContain("SetupChecklist");
  expect(names).toContain("ClientPageTabs");
});

it("another agency's client is a 404", async () => {
  await expect(render({}, "a1", "agB")).rejects.toThrow("notFound");
});

/** Props of every element whose component is named `name`. */
function propsOf(node: unknown, name: string): Record<string, unknown>[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => propsOf(n, name));
  const el = node as ReactElement<Record<string, unknown>>;
  const own = typeof el.type === "function" && (el.type as { name: string }).name === name ? [el.props] : [];
  return [...own, ...propsOf(el.props?.children, name)];
}

it("the report link panel gets the current link (none without one)", async () => {
  const none = propsOf(await AgencyClientPage({ params: Promise.resolve({ agencyId: "agA", clientId: "a1" }), searchParams: Promise.resolve({ tab: "setup" }) }), "ReportLinkPanel");
  expect(none[0].current).toBeNull();
  currentLink.mockResolvedValue({ id: "l1", url: "https://example.test/r/abc", createdAt: new Date("2026-12-01T00:00:00Z") });
  const withLink = propsOf(await AgencyClientPage({ params: Promise.resolve({ agencyId: "agA", clientId: "a1" }), searchParams: Promise.resolve({ tab: "setup" }) }), "ReportLinkPanel");
  expect(currentLink).toHaveBeenCalledWith("agA", "a1");
  expect(withLink[0].current).toEqual({ url: "https://example.test/r/abc", createdAt: "2026-12-01T00:00:00.000Z" });
});

it("the Report tab sits between This month and Setup and renders the editor for the team", async () => {
  reportReady.mockResolvedValueOnce(true);
  const tree = await AgencyClientPage({ params: Promise.resolve({ agencyId: "agA", clientId: "a1" }), searchParams: Promise.resolve({ tab: "report", reportMonth: "2026-09" }) });
  const tabs = propsOf(tree, "ClientPageTabs")[0].tabs as { key: string; badge?: string }[];
  expect(tabs.map((t) => t.key)).toEqual(["this-month", "report", "setup"]);
  expect(tabs.find((t) => t.key === "report")?.badge).toBe("Draft ready");
  expect(loadReportTab).toHaveBeenCalledWith("agA", "a1", "2026-09");
  expect(propsOf(tree, "MonthlyReportEditor")[0]).toMatchObject({ scope: "team", clientAccountId: "a1", readOnly: false, readOnlyNote: "Only admins and managers can change this" });
});
