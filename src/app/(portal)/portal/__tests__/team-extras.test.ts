/**
 * @jest-environment node
 */
// Team-only extras inside the agency's portal (design 2026-12-08-team-uses-agency-portal):
// Accounts and Settings for a team ADMIN/MANAGER only, and the team's top of the Clients page,
// table and Board tab. Agency staff see exactly what they saw before.
import type { ReactElement } from "react";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: (...a: unknown[]) => portalAuth(...a) }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => jest.fn() }));

const PORTAL_ROWS = [{ id: "a1", agencyId: "agA", businessName: "A Plumbing" }];
const TEAM_ROWS = [
  { id: "a1", agencyId: "agA", businessName: "A Plumbing" },
  { id: "b1", agencyId: "agB", businessName: "B Roofing" },
];
const listPortalClientAccounts = jest.fn(async () => PORTAL_ROWS);
jest.mock("@/actions/portal-clients", () => ({ listPortalClientAccounts: () => listPortalClientAccounts() }));
const listClientAccounts = jest.fn(async () => TEAM_ROWS);
jest.mock("@/actions/clients", () => ({ listClientAccounts: () => listClientAccounts() }));
const AGENCIES = [{ id: "agA", name: "A", kind: "WHITE_LABEL" }];
const listAgencies = jest.fn(async () => AGENCIES);
jest.mock("@/actions/agencies", () => ({ listAgencies: () => listAgencies() }));
const loadAgentAvailable = jest.fn<Promise<boolean>, [string, string]>(async () => true);
jest.mock("@/lib/agency-agents/enabled", () => ({ loadAgentAvailable: (id: string, viewer: string) => loadAgentAvailable(id, viewer) }));

const AGENCY = { id: "agA", name: "A" };
const LOGINS = [{ id: "l1", accountEmail: "a@x.com", status: "CONNECTED" }];
const loadTeamAgency = jest.fn<Promise<unknown>, [string]>(async () => ({ agency: AGENCY, reportingLogins: LOGINS }));
const BOARD = { rows: [{ clientAccountId: "a1" }], counts: { full: 0, partial: 0, none: 1 } };
const extras = {
  clientEmail: { state: "NOT_READY", reason: "Set a client reply-to email" },
  health: { openCount: 2, needsAttention: [{ key: "x" }], agencies: [{ setUp: false }] },
  board: BOARD,
  steps: [{ key: "logins" }],
};
const loadTeamClientsExtras = jest.fn<Promise<unknown>, [string, string]>(async () => extras);
jest.mock("@/lib/agencies/team-portal", () => ({
  loadTeamAgency: (id: string) => loadTeamAgency(id),
  loadTeamClientsExtras: (id: string, role: string) => loadTeamClientsExtras(id, role),
}));

// Components as named stubs, so the tree shows which rendered and with what.
jest.mock("@/components/analytics/clients/ClientsAdminView", () => ({ ClientsAdminView: function ClientsAdminView() { return null; } }));
jest.mock("@/components/agency-workspace/ClientBoard", () => ({
  ClientBoard: function ClientBoard() { return null; },
  parseBoardTab: (v: string | undefined) => (v === "setup" || v === "due" ? v : "all"),
}));
jest.mock("@/components/health/NeedsAttention", () => ({ NeedsAttention: function NeedsAttention() { return null; } }));
jest.mock("@/components/agency-workspace/AgencySetupChecklist", () => ({ AgencySetupChecklist: function AgencySetupChecklist() { return null; } }));
jest.mock("@/components/agencies/ClientEmailNotice", () => ({ ClientEmailNotice: function ClientEmailNotice() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyDetail", () => ({
  AgencyAccounts: function AgencyAccounts() { return null; },
  AgencyHeader: function AgencyHeader() { return null; },
  AgencySettings: function AgencySettings() { return null; },
}));
jest.mock("@/components/admin/agencies/AgencyFeatures", () => ({ AgencyFeatures: function AgencyFeatures() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyIntakeSection", () => ({ AgencyIntakeSection: function AgencyIntakeSection() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyPlaybookCard", () => ({ AgencyPlaybookCard: function AgencyPlaybookCard() { return null; } }));
jest.mock("@/lib/agencies/playbook", () => ({ readAgencyPlaybook: async () => null }));
const loadPortalAgencySettings = jest.fn<Promise<unknown>, [string]>(async () => ({ id: "agA", connections: [], onPlatform: [] }));
const loadPortalAccounts = jest.fn<Promise<unknown>, [string]>(async () => ({
  agency: { id: "agA", connections: [], onPlatform: [], whatsappMode: null },
  reportingLogins: [],
}));
const loadBrokenOwnLogins = jest.fn<Promise<string[]>, [string, string]>(async () => []);
jest.mock("@/lib/agencies/portal-settings-data", () => ({
  loadPortalAgencySettings: (id: string) => loadPortalAgencySettings(id),
  loadPortalAccounts: (id: string) => loadPortalAccounts(id),
  loadBrokenOwnLogins: (id: string, viewer: string) => loadBrokenOwnLogins(id, viewer),
}));

import PortalHome from "@/app/(portal)/portal/page";
import PortalSettingsPage from "@/app/(portal)/portal/settings/page";

const owner = { viewer: "agency", userId: "o1", agencyId: "agA", agencyRole: "OWNER", canWrite: true };
const manager = { viewer: "team", userId: "m1", agencyId: "agA", teamRole: "MANAGER", canWrite: true };
const admin = { viewer: "team", userId: "ad1", agencyId: "agA", teamRole: "ADMIN", canWrite: true };
const member = { viewer: "team", userId: "mb1", agencyId: "agA", teamRole: "MEMBER", canWrite: false };

/** Props of every element whose component is named `name`. */
function propsOf(node: unknown, name: string): Record<string, unknown>[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => propsOf(n, name));
  const el = node as ReactElement<Record<string, unknown>>;
  const own = typeof el.type === "function" && (el.type as { name: string }).name === name ? [el.props] : [];
  return [...own, ...propsOf(el.props?.children, name)];
}
function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}
function hrefsOf(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(hrefsOf);
  const props = (node as ReactElement<{ href?: unknown; children?: unknown }>).props;
  if (!props) return [];
  return [...(typeof props.href === "string" ? [props.href] : []), ...hrefsOf(props.children)];
}

const home = (sp: Record<string, string> = {}) => PortalHome({ searchParams: Promise.resolve(sp) });

describe("Chat with AI on the Clients table", () => {
  it.each([
    ["agency staff", owner, { host: "portal", viewer: undefined }],
    ["a team MANAGER", manager, { host: "team" }],
    // On the agency's own table, so the chat must be told it is our team looking.
    ["a team MEMBER", member, { host: "portal", viewer: "team" }],
  ])("%s get this agency's AI agent, keyed by its id", async (_who, me, props) => {
    portalAuth.mockResolvedValue(me);
    const views = propsOf(await home(), "ClientsAdminView");
    expect(views).toHaveLength(1);
    expect(views[0].aiAgents).toEqual({ agA: true });
    expect(loadAgentAvailable).toHaveBeenCalledWith("agA", me.viewer);
    for (const [k, v] of Object.entries(props)) expect([k, views[0][k]]).toEqual([k, v]);
  });
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe.each([
  ["/portal/settings?tab=accounts", () => PortalSettingsPage({ searchParams: Promise.resolve({ tab: "accounts" }) }), loadPortalAccounts],
  ["/portal/settings", () => PortalSettingsPage({ searchParams: Promise.resolve({}) }), loadPortalAgencySettings],
])("%s", (_path, render, loader) => {
  it("agency staff get the portal view of their own agency, never the team loader", async () => {
    portalAuth.mockResolvedValue(owner);
    const tree = await render();
    expect(loadTeamAgency).not.toHaveBeenCalled();
    expect(loader).toHaveBeenCalledWith("agA");
    expect(componentNames(tree)).not.toContain("AgencyHeader");
  });

  it("a team MEMBER sees the page read-only (portal view, no team loader)", async () => {
    portalAuth.mockResolvedValue(member);
    const tree = await render();
    expect(loadTeamAgency).not.toHaveBeenCalled();
    expect(loader).toHaveBeenCalledWith("agA");
    expect(componentNames(tree)).not.toContain("AgencyHeader");
  });

  it("sends a signed-out visitor to sign in", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(render()).rejects.toThrow("redirect:/client-login");
  });

  it("renders for a team MANAGER with the picked agency's id", async () => {
    portalAuth.mockResolvedValue(manager);
    await render();
    expect(loadTeamAgency).toHaveBeenCalledWith("agA");
  });

  it("is a 404 when the agency is gone", async () => {
    portalAuth.mockResolvedValue(admin);
    loadTeamAgency.mockResolvedValueOnce(null);
    await expect(render()).rejects.toThrow("notFound");
  });
});

it("a team MANAGER on Connected accounts gets the header with the agency and its reporting logins", async () => {
  portalAuth.mockResolvedValue(manager);
  const tree = await PortalSettingsPage({ searchParams: Promise.resolve({ tab: "accounts" }) });
  expect(propsOf(tree, "AgencyHeader")[0]).toMatchObject({ agency: AGENCY, reportingLogins: LOGINS });
  expect(propsOf(tree, "AgencyHeader")[0]).not.toHaveProperty("canPreview");
});

it("Accounts shows the agency's logins with the reporting login connectable", async () => {
  portalAuth.mockResolvedValue(admin);
  const tree = await PortalSettingsPage({ searchParams: Promise.resolve({ tab: "accounts" }) });
  expect(propsOf(tree, "AgencyAccounts")[0]).toMatchObject({ agency: AGENCY, reportingLogins: LOGINS, canConnectReporting: true });
});

it("Settings shows each tab's section for that agency", async () => {
  portalAuth.mockResolvedValue(manager);
  const at = (tab: string) => PortalSettingsPage({ searchParams: Promise.resolve({ tab }) });
  expect(propsOf(await at("general"), "AgencySettings")[0]).toMatchObject({ agency: AGENCY });
  expect(propsOf(await at("intake"), "AgencyIntakeSection")[0]).toMatchObject({ agencyId: "agA" });
  expect(propsOf(await at("playbook"), "AgencyPlaybookCard")[0]).toMatchObject({ agencyId: "agA", initial: null });
});

describe("Clients page", () => {
  it("agency staff get exactly the portal table, no team extras", async () => {
    portalAuth.mockResolvedValue(owner);
    const tree = (await home({ view: "board" })) as ReactElement<Record<string, unknown>>;
    expect((tree.type as { name: string }).name).toBe("ClientsAdminView");
    expect(tree.props).toEqual({ host: "portal", clients: PORTAL_ROWS, aiAgents: { agA: true } });
    expect(loadTeamClientsExtras).not.toHaveBeenCalled();
    expect(listClientAccounts).not.toHaveBeenCalled();
    expect(listAgencies).not.toHaveBeenCalled();
  });

  it("agency staff with a broken own login get one line per login above the table, linking to its row", async () => {
    portalAuth.mockResolvedValue(owner);
    loadBrokenOwnLogins.mockResolvedValueOnce(["GOOGLE_GBP"]);
    const tree = await home();
    expect(loadBrokenOwnLogins).toHaveBeenCalledWith("agA", "agency");
    expect(propsOf(tree, "ReconnectLoginsNotice")[0]).toEqual({ services: ["GOOGLE_GBP"] });
    expect(propsOf(tree, "ClientsAdminView")[0]).toEqual({ host: "portal", clients: PORTAL_ROWS, aiAgents: { agA: true } });
    const { reconnectLines } = jest.requireActual("@/components/portal/ReconnectLoginsNotice");
    expect(reconnectLines(["GOOGLE_GBP"])).toEqual([
      {
        service: "GOOGLE_GBP",
        text: "Your Google Business Profile login needs reconnecting",
        href: "/portal/settings?tab=accounts&focus=GOOGLE_GBP",
      },
    ]);
  });

  it("a team MANAGER gets Health, the checklist, the not-ready notice and the team table for this agency only", async () => {
    portalAuth.mockResolvedValue(manager);
    const tree = await home();
    expect(loadTeamClientsExtras).toHaveBeenCalledWith("agA", "MANAGER");
    expect(propsOf(tree, "NeedsAttention")[0]).toMatchObject({ total: 2, notSetUp: 1 });
    expect(propsOf(tree, "AgencySetupChecklist")[0]).toMatchObject({ steps: extras.steps });
    expect(propsOf(tree, "ClientEmailNotice")[0]).toMatchObject({ state: extras.clientEmail, showNotReady: true });
    const table = propsOf(tree, "ClientsAdminView");
    expect(table).toHaveLength(1);
    expect(table[0]).toMatchObject({ host: "team", agencies: AGENCIES, defaultAgencyId: "agA" });
    // The team list action follows the scope cookie; the page keeps it to this agency regardless.
    expect((table[0].clients as { id: string }[]).map((c) => c.id)).toEqual(["a1"]);
    expect(componentNames(tree)).not.toContain("ClientBoard");
    expect(hrefsOf(tree)).toEqual(expect.arrayContaining(["/portal", "/portal?view=board"]));
  });

  it("?view=board shows the board (team links kept inside the portal) instead of the table", async () => {
    portalAuth.mockResolvedValue(admin);
    const tree = await home({ view: "board", tab: "due" });
    expect(componentNames(tree)).not.toContain("ClientsAdminView");
    expect(propsOf(tree, "ClientBoard")[0]).toMatchObject({
      board: BOARD,
      host: "team",
      inPortal: true,
      agencyId: "agA",
      tab: "due",
      canAdd: true,
      showSummary: false,
    });
  });

  it("a team MEMBER sees the extras and the agency's table read-only (the team table would open write paths)", async () => {
    portalAuth.mockResolvedValue(member);
    const tree = await home();
    expect(loadTeamClientsExtras).toHaveBeenCalledWith("agA", "MEMBER");
    expect(componentNames(tree)).toEqual(expect.arrayContaining(["NeedsAttention", "AgencySetupChecklist"]));
    expect(propsOf(tree, "ClientsAdminView")[0]).toMatchObject({ host: "portal", clients: PORTAL_ROWS, readOnly: true });
    expect(listClientAccounts).not.toHaveBeenCalled();
    const board = propsOf(await home({ view: "board" }), "ClientBoard")[0];
    expect(board).toMatchObject({ canAdd: false });
  });

  it("no Health block when nothing is open; the layout's 7-day notice isn't repeated", async () => {
    portalAuth.mockResolvedValue(manager);
    loadTeamClientsExtras.mockResolvedValueOnce({
      ...extras,
      clientEmail: { state: "SCHEDULED", startsAt: new Date("2026-12-15T00:00:00Z") },
      health: { openCount: 0, needsAttention: [], agencies: [] },
    });
    const names = componentNames(await home());
    expect(names).not.toContain("NeedsAttention");
    expect(names).not.toContain("ClientEmailNotice");
    expect(names).toContain("AgencySetupChecklist");
  });
});
