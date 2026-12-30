/**
 * @jest-environment node
 */
// The agency's client page in three tabs: the starting tab follows setup, each tab loads only its own data.
import type { ReactElement } from "react";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
  unstable_rethrow: jest.fn(),
}));

const ROWS = [
  { id: "a1", agencyId: "agA", website: "aplumbing.com", businessName: "A Plumbing", status: "ACTIVE", project: null, reportDay: 5, createdAt: new Date("2026-09-15T00:00:00Z") },
  { id: "b1", agencyId: "agB", businessName: "B Roofing", status: "ACTIVE", project: null, reportDay: null, createdAt: new Date("2026-09-15T00:00:00Z") },
];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    const mine = ROWS.filter((r) => r.agencyId === agencyId);
    return {
      clientAccount: { findFirst: async ({ where }: { where: { id: string } }) => mine.find((r) => r.id === where.id) ?? null },
    };
  },
}));
// portalMayRunNow (map grids Run now) reads the agency: map grids on, Run now not switched on.
const agencyFindUnique = jest.fn(async () => ({ kind: "WHITE_LABEL", features: ["tool:map-grids"] }));
jest.mock("@/lib/prisma", () => {
  const agency = { findUnique: (...a: unknown[]) => (agencyFindUnique as unknown as (...x: unknown[]) => unknown)(...a) };
  const db: object = new Proxy({}, { get: (_t, key) => (key === "agency" ? agency : jest.fn()) });
  return { __esModule: true, default: db };
});
const tasksOn = jest.fn(async () => false);
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: (...a: unknown[]) => (tasksOn as unknown as (...x: unknown[]) => Promise<boolean>)(...a) }));
jest.mock("@/lib/map-grids/feature", () => ({ agencyHasMapGrids: jest.fn(async () => false) }));
const TEAM_PICKS = [{ name: "locations/1", title: "A Plumbing", address: null, placeId: "ChIJ-team" }];
const PORTAL_PICKS = [{ name: "locations/1", title: "A Plumbing", address: null, placeId: null }];
const teamGbpPicks = jest.fn(async () => TEAM_PICKS);
jest.mock("@/lib/agencies/team-portal", () => ({ loadTeamGbpPicks: (...a: unknown[]) => (teamGbpPicks as unknown as (...x: unknown[]) => unknown)(...a) }));
const portalLocations = jest.fn(async () => PORTAL_PICKS);
const portalGrids = jest.fn(async () => []);
jest.mock("@/lib/portal/map-grids", () => ({
  getPortalMapGrids: (...a: unknown[]) => (portalGrids as unknown as (...x: unknown[]) => unknown)(...a),
  getPortalMapGridLocations: (...a: unknown[]) => (portalLocations as unknown as (...x: unknown[]) => unknown)(...a),
}));

const NONE = { fb: false, googleAds: false, lsa: false, ghl: false, ga: false, gsc: false, gbp: false, geogrid: false, adviceLocal: false };
const linkedAccounts = jest.fn(async () => ({ count: 0, links: NONE as Record<string, boolean> }));
const linkedIds = { mockResolvedValue: (n: number) => linkedAccounts.mockResolvedValue({ count: n, links: { ...NONE, gsc: n > 0 } }) };
jest.mock("@/lib/agency-workspace/client-setup", () => ({
  ...jest.requireActual("@/lib/agency-workspace/client-setup"),
  loadClientLinkedAccounts: (...a: unknown[]) => (linkedAccounts as unknown as (...x: unknown[]) => Promise<unknown>)(...a),
}));
const getOnboarding = jest.fn(async () => null);
jest.mock("@/lib/portal/onboarding", () => ({ getPortalOnboarding: (...a: unknown[]) => (getOnboarding as unknown as (...x: unknown[]) => unknown)(...a) }));
const getAutomations = jest.fn(async () => []);
jest.mock("@/lib/portal/automations", () => ({ getPortalAutomations: (...a: unknown[]) => (getAutomations as unknown as (...x: unknown[]) => unknown)(...a) }));
const reportTab = { month: "2026-11", months: [], row: null, preview: null, defaultPeriod: { start: "2026-11-01", end: "2026-11-30" } };
const loadReportTab = jest.fn(async () => reportTab);
const reportReady = jest.fn(async () => false);
jest.mock("@/lib/reports/monthly/tab-data", () => ({
  loadReportTab: (...a: unknown[]) => (loadReportTab as unknown as (...x: unknown[]) => unknown)(...a),
  reportReadyFor: (...a: unknown[]) => (reportReady as unknown as (...x: unknown[]) => unknown)(...a),
}));
const getAnalytics = jest.fn(async () => ({
  state: "ready",
  window: "30d",
  windowLabel: "Last 30 days",
  links: { gsc: true },
  kpis: {},
  sections: {},
}));
jest.mock("@/lib/portal/analytics", () => ({
  ...jest.requireActual("@/lib/portal/analytics"),
  getPortalClientAnalytics: (...a: unknown[]) => (getAnalytics as unknown as (...x: unknown[]) => unknown)(...a),
}));
const goalsMock = jest.fn(async () => null as null | { goal: string });
jest.mock("@/lib/reports/goals", () => ({ getGoals: (...a: unknown[]) => (goalsMock as unknown as (...x: unknown[]) => unknown)(...a) }));
const activeLink = { revokedAt: null, expired: false };
const linkRows = jest.fn(() => [] as unknown[]);
const currentLink = jest.fn(async () => null as null | { id: string; url: string; createdAt: Date });
jest.mock("@/lib/reports/links", () => ({
  listReportLinks: jest.fn(async () => []),
  currentReportLink: (...a: unknown[]) => (currentLink as unknown as (...x: unknown[]) => unknown)(...a),
  toLinkRows: () => linkRows(),
}));
jest.mock("@/lib/reports/work-panel-data", () => ({
  loadWorkPanelData: jest.fn(async () => ({ month: "2026-12", current: "2026-12", previous: "2026-11", dateRange: {}, items: [{ hidden: false }, { hidden: true }], more: 0, manual: [{}], plan: null })),
}));

// The Files card's read (Setup tab only).
const listFiles = jest.fn<Promise<unknown[]>, [string]>(async () => []);
jest.mock("@/actions/portal-client-files", () => ({ listPortalClientFiles: (id: string) => listFiles(id) }));

const agentAvailable = jest.fn<Promise<boolean>, [string, string]>(async () => false);
jest.mock("@/lib/agency-agents/enabled", () => ({ loadAgentAvailable: (id: string, viewer: string) => agentAvailable(id, viewer) }));
const listDeliverables = jest.fn<Promise<unknown>, [string]>(async () => []);
const listActions = jest.fn<Promise<unknown>, [string]>(async () => []);
jest.mock("@/actions/agency-agent-chat", () => ({
  listClientDeliverables: (id: string) => listDeliverables(id),
  listClientActions: (id: string) => listActions(id),
}));
// Named stubs: the real cards pull in react-markdown (ESM), and the tree only needs their props.
jest.mock("@/components/agency-agents/ClientAgentsButton", () => ({ ClientAgentsButton: function ClientAgentsButton() { return null; } }));
jest.mock("@/components/agency-agents/ClientDeliverablesCard", () => ({ ClientDeliverablesCard: function ClientDeliverablesCard() { return null; } }));
jest.mock("@/components/agency-agents/ClientActionsCard", () => ({ ClientActionsCard: function ClientActionsCard() { return null; } }));

import PortalClientPage from "@/app/(portal)/portal/clients/[clientId]/page";

const owner = { userId: "o1", agencyId: "agA", agencyRole: "OWNER", viewer: "agency", canWrite: true };

function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}

/** Props of every element whose component is named `name`. */
function propsOf(node: unknown, name: string): Record<string, unknown>[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => propsOf(n, name));
  const el = node as ReactElement<Record<string, unknown>>;
  const own = typeof el.type === "function" && (el.type as { name: string }).name === name ? [el.props] : [];
  return [...own, ...propsOf(el.props?.children, name)];
}
/** Strings and component names in an unrendered tree. */
function textOf(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? (el.type as { name: string }).name : "";
  return `${own} ${textOf(el.props?.children)}`;
}
/** Every `href` prop in an unrendered tree (no stringifying: the tree can be circular). */
function hrefsOf(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(hrefsOf);
  const props = (node as ReactElement<{ href?: unknown; children?: unknown }>).props;
  if (!props) return [];
  return [...(typeof props.href === "string" ? [props.href] : []), ...hrefsOf(props.children)];
}
const renderTree = async (sp: Record<string, string> = {}) =>
  PortalClientPage({ params: Promise.resolve({ clientId: "a1" }), searchParams: Promise.resolve(sp) });

const render = async (sp: Record<string, string> = {}, clientId = "a1") =>
  componentNames(await PortalClientPage({ params: Promise.resolve({ clientId }), searchParams: Promise.resolve(sp) }));

function allDone() {
  linkedIds.mockResolvedValue(2);
  goalsMock.mockResolvedValue({ goal: "More calls" });
  linkRows.mockReturnValue([activeLink]);
}

beforeEach(() => {
  jest.clearAllMocks();
  agentAvailable.mockResolvedValue(false);
  listDeliverables.mockResolvedValue([]);
  listActions.mockResolvedValue([]);
  listFiles.mockResolvedValue([]);
  tasksOn.mockResolvedValue(false);
  currentLink.mockResolvedValue(null);
  linkedIds.mockResolvedValue(0);
  goalsMock.mockResolvedValue(null);
  linkRows.mockReturnValue([]);
  portalAuth.mockResolvedValue(owner);
});

it("opens on Setup while a step is open", async () => {
  const names = await render();
  expect(names).toContain("ClientGoalsCard");
  expect(names).not.toContain("ClientWorkPanel");
});

it("opens on This month when every step is done", async () => {
  allDone();
  const names = await render();
  expect(names).toContain("ClientWorkPanel");
  expect(names).not.toContain("ReportNotes");
  expect(names).not.toContain("ClientGoalsCard");
  expect(loadReportTab).not.toHaveBeenCalled();
  expect(getAnalytics).not.toHaveBeenCalled();
  expect(getAutomations).not.toHaveBeenCalled();
});

it("?tab=results shows the analytics summary, not the work panel", async () => {
  const names = await render({ tab: "results" });
  expect(names).toContain("PortalClientSummary");
  expect(names).not.toContain("ClientWorkPanel");
  expect(getAutomations).not.toHaveBeenCalled();
});

it("shows the checklist and tabs on every tab", async () => {
  for (const tab of ["this-month", "report", "results", "setup"]) {
    const names = await render({ tab });
    expect(names).toContain("SetupChecklist");
    expect(names).toContain("ClientPageTabs");
  }
});

it("Setup renders accounts, report day, report link and automations, without the analytics store", async () => {
  const names = await render({ tab: "setup" });
  for (const n of ["PortalAccountsCard", "ReportDayCard", "ReportLinkPanel"]) expect(names).toContain(n);
  expect(getAutomations).toHaveBeenCalled();
  expect(getAnalytics).not.toHaveBeenCalled();
  expect(linkedAccounts).toHaveBeenCalledWith("agA", "a1");
});

it("the Files card's read runs only on the Setup tab", async () => {
  const names = await render({ tab: "setup" });
  expect(names).toContain("ClientFilesCard");
  expect(listFiles.mock.calls).toEqual([["a1"]]);
  listFiles.mockClear();
  for (const tab of ["this-month", "report", "results"]) {
    expect(await render({ tab })).not.toContain("ClientFilesCard");
  }
  expect(listFiles).not.toHaveBeenCalled();
});

it("agency A can't open agency B's client", async () => {
  await expect(render({}, "b1")).rejects.toThrow("notFound");
});

it("shows the website under the name", async () => {
  const tree = textOf(await renderTree({ tab: "setup" }));
  expect(tree).toContain("aplumbing.com");
});

it("Results says nothing is linked yet for null and no-data shapes", async () => {
  const text = async () => textOf(await renderTree({ tab: "results" }));
  getAnalytics.mockResolvedValueOnce(null as never);
  expect(await text()).toContain("Results show here once");
  getAnalytics.mockResolvedValueOnce({ state: "ready", window: "30d", windowLabel: "x", links: { gsc: false, ga: false }, kpis: {}, sections: {} } as never);
  const t = await text();
  expect(t).toContain("Results show here once");
  expect(t).not.toContain("PortalClientSummary");
});

it("Results shows the summary when a source is linked", async () => {
  expect(textOf(await renderTree({ tab: "results" }))).not.toContain("Results show here once");
});

it("the accounts card and the checklist read the same linked ids", async () => {
  linkedIds.mockResolvedValue(1);
  const tree = await renderTree({ tab: "setup" });
  expect(propsOf(tree, "PortalAccountsCard")[0].links).toMatchObject({ gsc: true, ga: false });
  const steps = propsOf(tree, "SetupChecklist")[0].steps as { key: string; done: boolean }[];
  expect(steps.find((x) => x.key === "accounts")?.done).toBe(true);
});

it("nothing linked: the card lists every source as not linked and the checklist agrees", async () => {
  const tree = await renderTree({ tab: "setup" });
  const links = propsOf(tree, "PortalAccountsCard")[0].links as Record<string, boolean>;
  expect(links).not.toBeNull();
  expect(Object.values(links).some(Boolean)).toBe(false);
  const steps = propsOf(tree, "SetupChecklist")[0].steps as { key: string; done: boolean }[];
  expect(steps.find((x) => x.key === "accounts")?.done).toBe(false);
});

it("Setup links keep the window and work month", async () => {
  const tree = await renderTree({ tab: "setup", window: "90d", workMonth: "2026-11" });
  const href = propsOf(tree, "SetupChecklist")[0].setupHref as string;
  expect(href).toContain("window=90d");
  expect(href).toContain("workMonth=2026-11");
  expect(href).toContain("tab=setup");
});

it("the This month badge counts the current month even when workMonth is last month", async () => {
  const wp = jest.requireMock("@/lib/reports/work-panel-data").loadWorkPanelData as jest.Mock;
  wp.mockImplementation(async (_a: string, _c: string, m?: string) => ({
    month: m ?? "2026-12", current: "2026-12", previous: "2026-11", dateRange: {}, more: 0, plan: null,
    items: m ? [] : [{ hidden: false }, { hidden: false }], manual: m ? [] : [{}],
  }));
  allDone();
  const tabs = propsOf(await renderTree({ workMonth: "2026-11" }), "ClientPageTabs")[0].tabs as { key: string; badge?: string }[];
  expect(tabs.find((t) => t.key === "this-month")?.badge).toBe("3 done");
  wp.mockImplementation(async () => ({ month: "2026-12", current: "2026-12", previous: "2026-11", dateRange: {}, items: [{ hidden: false }, { hidden: true }], more: 0, manual: [{}], plan: null }));
});

it("a team MEMBER is read-only on the Setup cards", async () => {
  portalAuth.mockResolvedValue({ ...owner, viewer: "team", teamRole: "MEMBER", canWrite: false });
  const tree = await renderTree({ tab: "setup" });
  for (const n of ["ClientGoalsCard", "ReportDayCard", "ReportLinkPanel"]) expect(propsOf(tree, n)[0].readOnly).toBe(true);
});

it("there is no Tasks tab, with the feature on or off, and an old ?tab=tasks falls back", async () => {
  const keys = async (sp: Record<string, string> = { tab: "setup" }) =>
    (propsOf(await renderTree(sp), "ClientPageTabs")[0].tabs as { key: string }[]).map((t) => t.key);
  expect(await keys()).toEqual(["this-month", "report", "results", "setup"]);
  tasksOn.mockResolvedValue(true);
  expect(await keys()).toEqual(["this-month", "report", "results", "setup"]);
  const names = await render({ tab: "tasks" });
  expect(names).not.toContain("PortalTaskBoard");
  expect(names).toContain("ClientGoalsCard");
});

it("Open project shows beside See what the client sees only when the feature is on", async () => {
  expect(textOf(await renderTree({ tab: "setup" }))).not.toContain("Open project");
  tasksOn.mockResolvedValue(true);
  const tree = await renderTree({ tab: "setup" });
  expect(textOf(tree)).toContain("Open project");
  expect(hrefsOf(tree)).toContain("/portal/projects/a1");
});

it("the This month panel's tasks link goes to the client's project", async () => {
  allDone();
  tasksOn.mockResolvedValue(true);
  expect(propsOf(await renderTree(), "ClientWorkPanel")[0].tasksHref).toBe("/portal/projects/a1");
});

it("the This month panel has no tasks link when the feature is off", async () => {
  allDone();
  tasksOn.mockResolvedValue(false);
  expect(propsOf(await renderTree(), "ClientWorkPanel")[0].tasksHref).toBeUndefined();
});

it("the report link panel gets the current link (none without one)", async () => {
  const none = propsOf(await renderTree({ tab: "setup" }), "ReportLinkPanel");
  expect(none[0].current).toBeNull();
  currentLink.mockResolvedValue({ id: "l1", url: "https://example.test/r/abc", createdAt: new Date("2026-12-01T00:00:00Z") });
  const withLink = propsOf(await renderTree({ tab: "setup" }), "ReportLinkPanel");
  expect(currentLink).toHaveBeenCalledWith("agA", "a1");
  expect(withLink[0].current).toEqual({ id: "l1", url: "https://example.test/r/abc" });
});

it("?tab=report renders the report editor with the month, the contact flag and read-only for a MEMBER", async () => {
  const tree = await renderTree({ tab: "report", reportMonth: "2026-10" });
  expect(loadReportTab).toHaveBeenCalledWith("agA", "a1", "2026-10");
  const p = propsOf(tree, "MonthlyReportEditor")[0];
  expect(p).toMatchObject({ scope: "portal", clientAccountId: "a1", data: reportTab, readOnly: false, hasContactEmail: false });
  expect(componentNames(tree)).not.toContain("ClientWorkPanel");
  expect(componentNames(tree)).not.toContain("PortalReports");
  portalAuth.mockResolvedValue({ ...owner, viewer: "team", teamRole: "MEMBER", canWrite: false });
  expect(propsOf(await renderTree({ tab: "report" }), "MonthlyReportEditor")[0].readOnly).toBe(true);
});

it("the Report tab sits after This month and says Draft ready when last month's draft waits", async () => {
  reportReady.mockResolvedValueOnce(true);
  const tabs = propsOf(await renderTree({ tab: "setup" }), "ClientPageTabs")[0].tabs as { key: string; badge?: string }[];
  expect(tabs.map((t) => t.key)).toEqual(["this-month", "report", "results", "setup"]);
  expect(tabs.find((t) => t.key === "report")?.badge).toBe("Draft ready");
  expect(reportReady).toHaveBeenCalledWith("agA", "a1");
  const again = propsOf(await renderTree({ tab: "setup" }), "ClientPageTabs")[0].tabs as { key: string; badge?: string }[];
  expect(again.find((t) => t.key === "report")?.badge).toBeUndefined();
});

describe("team viewer (team extras, design 2026-12-08)", () => {
  const manager = { userId: "m1", agencyId: "agA", viewer: "team", teamRole: "MANAGER", canWrite: true };
  const member = { userId: "mb1", agencyId: "agA", viewer: "team", teamRole: "MEMBER", canWrite: false };
  const wp = () => jest.requireMock("@/lib/reports/work-panel-data").loadWorkPanelData as jest.Mock;

  it("Setup: a team ADMIN/MANAGER gets the full Data sources card linking to the portal's Accounts", async () => {
    portalAuth.mockResolvedValue(manager);
    const tree = await renderTree({ tab: "setup" });
    expect(propsOf(tree, "DataSourcesCard")[0]).toMatchObject({ clientAccountId: "a1", connectLoginHref: "/portal/accounts" });
    expect(componentNames(tree)).not.toContain("PortalAccountsCard");
    expect(propsOf(tree, "ClientAccessPanel")[0]).toMatchObject({ scope: "portal", loginHref: "/portal/accounts" });
  });

  it("Setup: agency staff keep the simple accounts card", async () => {
    const tree = await renderTree({ tab: "setup" });
    expect(componentNames(tree)).toContain("PortalAccountsCard");
    expect(componentNames(tree)).not.toContain("DataSourcesCard");
    expect(propsOf(tree, "ClientAccessPanel")[0].loginHref).toBeUndefined();
  });

  it("Setup: a read-only team MEMBER gets the simple card (the team card would open write paths)", async () => {
    portalAuth.mockResolvedValue(member);
    const names = componentNames(await renderTree({ tab: "setup" }));
    expect(names).toContain("PortalAccountsCard");
    expect(names).not.toContain("DataSourcesCard");
  });

  it("?focus=<GOOGLE_*> opens Setup with that service's picker for the team; ?focus=report-day the report day", async () => {
    allDone();
    portalAuth.mockResolvedValue(manager);
    const tree = await renderTree({ focus: "GOOGLE_GA" });
    expect(propsOf(tree, "DataSourcesCard")[0].focus).toBe("GOOGLE_GA");
    const day = await renderTree({ focus: "report-day" });
    expect(propsOf(day, "ReportDayCard")[0].focused).toBe(true);
    expect(propsOf(day, "DataSourcesCard")[0].focus).toBeUndefined();
  });

  it("the team reads raw task titles, agency staff the brand-scrubbed ones", async () => {
    allDone();
    portalAuth.mockResolvedValue(manager);
    await renderTree();
    expect(wp().mock.calls.every((c) => c[4]?.scrub === false)).toBe(true);
    wp().mockClear();
    portalAuth.mockResolvedValue(owner);
    await renderTree();
    expect(wp().mock.calls.every((c) => c[4]?.scrub === true)).toBe(true);
  });

  it("a read-only MEMBER sees the team's read-only note, not the old preview note", async () => {
    portalAuth.mockResolvedValue(member);
    const tree = await renderTree({ tab: "setup" });
    for (const n of ["ClientGoalsCard", "ReportLinkPanel", "ClientAccessPanel"]) {
      expect(propsOf(tree, n)[0].readOnlyNote).toBe("Only admins and managers can change this");
    }
  });
});

describe("map grid business picker (Results tab, map grids on)", () => {
  const gridsOn = () => (jest.requireMock("@/lib/map-grids/feature").agencyHasMapGrids as jest.Mock).mockResolvedValue(true);
  afterEach(() => (jest.requireMock("@/lib/map-grids/feature").agencyHasMapGrids as jest.Mock).mockResolvedValue(false));

  it("a team viewer gets the team picker with place ids and raw errors", async () => {
    gridsOn();
    portalAuth.mockResolvedValue({ userId: "m1", agencyId: "agA", viewer: "team", teamRole: "MANAGER", canWrite: true });
    const tree = await renderTree({ tab: "results" });
    expect(teamGbpPicks).toHaveBeenCalledWith("a1");
    expect(portalLocations).not.toHaveBeenCalled();
    expect(portalGrids).toHaveBeenCalledWith("agA", "a1", { rawErrors: true });
    expect(propsOf(tree, "MapGridPanel")[0].gbpLocations).toEqual(TEAM_PICKS);
  });

  it("agency staff get their linked locations (no place ids) and neutral errors", async () => {
    gridsOn();
    const tree = await renderTree({ tab: "results" });
    expect(teamGbpPicks).not.toHaveBeenCalled();
    expect(portalLocations).toHaveBeenCalledWith("agA", "a1");
    expect(portalGrids).toHaveBeenCalledWith("agA", "a1", { rawErrors: false });
    expect(propsOf(tree, "MapGridPanel")[0].gbpLocations).toEqual(PORTAL_PICKS);
    expect(propsOf(tree, "MapGridPanel")[0].canRunNow).toBe(false);
  });

  it("another agency's client never reaches the team picker", async () => {
    gridsOn();
    portalAuth.mockResolvedValue({ userId: "m1", agencyId: "agA", viewer: "team", teamRole: "MANAGER", canWrite: true });
    await expect(render({ tab: "results" }, "b1")).rejects.toThrow("notFound");
    expect(teamGbpPicks).not.toHaveBeenCalled();
  });
});

describe("AI agent", () => {
  it("without the agent: no AI agent button and no saved work", async () => {
    allDone();
    const names = await render({ tab: "this-month" });
    expect(names).not.toContain("ClientAgentsButton");
    expect(names).not.toContain("ClientDeliverablesCard");
    expect(listDeliverables).not.toHaveBeenCalled();
  });

  it("with the agent: the header button (open at load only for agents=1) and saved work on This month", async () => {
    agentAvailable.mockResolvedValue(true);
    const D = [{ id: "d1" }];
    listDeliverables.mockResolvedValue(D);
    const tree = await renderTree({ tab: "this-month", agents: "1" });
    const button = propsOf(tree, "ClientAgentsButton")[0];
    expect(button).toMatchObject({ clientAccountId: "a1", viewer: "agency", canWrite: true, initialOpen: true });
    expect(agentAvailable).toHaveBeenCalledWith("agA", "agency");
    expect(propsOf(tree, "ClientDeliverablesCard")[0]).toMatchObject({ deliverables: D, canWrite: true });
    expect(listDeliverables).toHaveBeenCalledWith("a1");
    expect(propsOf(await renderTree({ tab: "this-month", agents: "yes" }), "ClientAgentsButton")[0].initialOpen).toBe(false);
  });

  it("saved work loads only on This month; a refused read shows the card's unavailable state", async () => {
    agentAvailable.mockResolvedValue(true);
    await render({ tab: "setup" });
    expect(listDeliverables).not.toHaveBeenCalled();
    listDeliverables.mockResolvedValue({ error: "Not found." });
    const tree = await renderTree({ tab: "this-month" });
    expect(propsOf(tree, "ClientDeliverablesCard")[0].deliverables).toBeNull();
  });

  it("a read-only team MEMBER gets the button and saved work with canWrite false", async () => {
    agentAvailable.mockResolvedValue(true);
    portalAuth.mockResolvedValue({ viewer: "team", userId: "mb1", agencyId: "agA", teamRole: "MEMBER", canWrite: false });
    const tree = await renderTree({ tab: "this-month" });
    expect(agentAvailable).toHaveBeenCalledWith("agA", "team");
    expect(propsOf(tree, "ClientAgentsButton")[0]).toMatchObject({ viewer: "team", canWrite: false });
    expect(propsOf(tree, "ClientDeliverablesCard")[0].canWrite).toBe(false);
  });

  it("ClientActionsCard renders with the agent", async () => {
    agentAvailable.mockResolvedValue(true);
    const A = [{ id: "a1" }];
    listActions.mockResolvedValue(A);
    const tree = await renderTree({ tab: "this-month" });
    expect(propsOf(tree, "ClientActionsCard")[0]).toMatchObject({ actions: A, canWrite: true });
    expect(listActions).toHaveBeenCalledWith("a1");
    // Above the saved work.
    const names = componentNames(tree);
    expect(names.indexOf("ClientActionsCard")).toBeGreaterThan(-1);
    expect(names.indexOf("ClientActionsCard")).toBeLessThan(names.indexOf("ClientDeliverablesCard"));
    // A refused read shows the card's unavailable state; a MEMBER gets it read-only.
    listActions.mockResolvedValue({ error: "Not found." });
    portalAuth.mockResolvedValue({ viewer: "team", userId: "mb1", agencyId: "agA", teamRole: "MEMBER", canWrite: false });
    const member = propsOf(await renderTree({ tab: "this-month" }), "ClientActionsCard")[0];
    expect(member).toMatchObject({ actions: null, canWrite: false });
  });

  it("actions load only on This month, with the agent or without", async () => {
    await render({ tab: "setup" });
    agentAvailable.mockResolvedValue(true);
    await render({ tab: "setup" });
    expect(listActions).not.toHaveBeenCalled();
  });

  describe("an agency with AI agents off", () => {
    const own = { id: "own", byAccountTeam: false };
    const byTeam = { id: "team", byAccountTeam: true };
    const cards = async () => propsOf(await renderTree({ tab: "this-month" }), "ClientActionsCard");

    it("no work of our team's: no card, also when the read is refused or fails", async () => {
      expect(await cards()).toEqual([]);
      listActions.mockResolvedValue([own]);
      expect(await cards()).toEqual([]);
      listActions.mockResolvedValue({ error: "Not found." });
      expect(await cards()).toEqual([]);
      listActions.mockRejectedValue(new Error("db down"));
      expect(await cards()).toEqual([]);
    });

    it("our team's live work shows, without any of the agency's own old actions", async () => {
      listActions.mockResolvedValue([own, byTeam]);
      const tree = await renderTree({ tab: "this-month" });
      expect(propsOf(tree, "ClientActionsCard")).toEqual([{ actions: [byTeam], canWrite: true, viewer: "agency", accountTeamOnly: true }]);
      const names = componentNames(tree);
      expect(names).not.toContain("ClientDeliverablesCard");
      expect(names).not.toContain("ClientAgentsButton");
      expect(listDeliverables).not.toHaveBeenCalled();
    });
  });

  it("the cards know who is looking, and with the agent on they hold every action", async () => {
    agentAvailable.mockResolvedValue(true);
    const all = [{ id: "own", byAccountTeam: false }, { id: "team", byAccountTeam: true }];
    listActions.mockResolvedValue(all);
    for (const me of [owner, { ...owner, viewer: "team", teamRole: "MANAGER" }]) {
      portalAuth.mockResolvedValue(me);
      const tree = await renderTree({ tab: "this-month" });
      expect(propsOf(tree, "ClientActionsCard")[0]).toMatchObject({ actions: all, viewer: me.viewer, accountTeamOnly: false });
      expect(propsOf(tree, "ClientDeliverablesCard")[0].viewer).toBe(me.viewer);
    }
  });
});

describe("the Websites link", () => {
  const MODULES = process.env.PLATFORM_ENABLED_MODULES;
  afterEach(() => {
    if (MODULES === undefined) delete process.env.PLATFORM_ENABLED_MODULES;
    else process.env.PLATFORM_ENABLED_MODULES = MODULES;
  });
  const link = async (viewer: "agency" | "team", modules: string) => {
    process.env.PLATFORM_ENABLED_MODULES = modules;
    // A team MEMBER reads the portal without writing.
    portalAuth.mockResolvedValue({ ...owner, viewer, canWrite: viewer === "agency" });
    const tree = await renderTree();
    return { linked: hrefsOf(tree).includes("/websites?client=a1"), text: textOf(tree) };
  };

  it("is there for our team while the module is on", async () => {
    expect((await link("team", "websites")).linked).toBe(true);
    expect((await link("team", "")).linked).toBe(false);
  });

  it("is never there for the agency", async () => {
    for (const modules of ["websites", ""]) {
      const { linked, text } = await link("agency", modules);
      expect(linked).toBe(false);
      expect(text).not.toContain("Websites");
    }
  });
});
