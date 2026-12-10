/**
 * @jest-environment node
 */
// The portal layout: agency staff see no change (no team bar, no team menu items, no agency list
// read); a team viewer gets the bar, the switcher's agencies and Accounts/Settings when they manage.
import type { ReactElement } from "react";

const portalAuth = jest.fn();
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth(), auth: () => auth() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => jest.fn() }));
const loadSwitcherAgencies = jest.fn(async () => [{ id: "agA", name: "A" }, { id: "agB", name: "B" }]);
jest.mock("@/lib/agencies/switcher-list", () => ({ loadSwitcherAgencies: () => loadSwitcherAgencies() }));
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand: jest.fn(async () => ({ name: "Bright Agency", logoUrl: null })) }));
jest.mock("@/lib/agencies/client-email-notice", () => ({ readClientEmailState: jest.fn(async () => ({ state: "NOT_READY", reason: "x" })) }));
jest.mock("@/lib/agencies/features", () => ({ agencyFeatures: jest.fn(async () => ["tool:gbp"]) }));
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: jest.fn(async () => false) }));
const loadEnabledAgents = jest.fn<Promise<string[]>, [string]>(async () => []);
jest.mock("@/lib/agency-agents/enabled", () => ({ loadEnabledAgents: (id: string) => loadEnabledAgents(id) }));
jest.mock("@/components/portal/PortalSidebar", () => ({ PortalSidebar: function PortalSidebar() { return null; } }));
jest.mock("@/components/agencies/ClientEmailNotice", () => ({ ClientEmailNotice: function ClientEmailNotice() { return null; } }));

import PortalLayout from "@/app/(portal)/portal/layout";
import { portalNav, type PortalNavOptions } from "@/components/portal/portal-nav";

function propsOf(node: unknown, name: string): Record<string, unknown>[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => propsOf(n, name));
  const el = node as ReactElement<Record<string, unknown>>;
  const own = typeof el.type === "function" && (el.type as { name: string }).name === name ? [el.props] : [];
  return [...own, ...propsOf(el.props?.children, name)];
}

const render = () => PortalLayout({ children: null });

it("shows the AI agents link only when the agency has an agent on", async () => {
  portalAuth.mockResolvedValue({ viewer: "agency", userId: "o1", agencyId: "agA", agencyRole: "OWNER", canWrite: true });
  loadEnabledAgents.mockResolvedValueOnce(["content"]);
  const on = propsOf(await render(), "PortalSidebar")[0];
  expect(loadEnabledAgents).toHaveBeenCalledWith("agA");
  expect((on.navOptions as PortalNavOptions).agents).toBe(true);
  loadEnabledAgents.mockResolvedValueOnce([]);
  const off = propsOf(await render(), "PortalSidebar")[0];
  expect((off.navOptions as PortalNavOptions).agents).toBe(false);
});

beforeEach(() => jest.clearAllMocks());

it("agency staff get no team prop, no PortalTeamBar and no agency list", async () => {
  portalAuth.mockResolvedValue({ viewer: "agency", userId: "o1", agencyId: "agA", agencyRole: "OWNER", canWrite: true });
  const tree = await render();
  const sidebar = propsOf(tree, "PortalSidebar")[0];
  expect(sidebar.team).toBeUndefined();
  expect(sidebar.showSignOut).toBe(true);
  expect(loadSwitcherAgencies).not.toHaveBeenCalled();
  // Plain data only: a function (an icon component) can't be passed to the client sidebar.
  expect(JSON.parse(JSON.stringify(sidebar.navOptions))).toEqual(sidebar.navOptions);
  const nav = portalNav(sidebar.navOptions as PortalNavOptions);
  const hrefs = [...nav.main, ...nav.tools, nav.settings].map((n) => n.href);
  expect(hrefs).not.toContain("/portal/accounts");
  expect(hrefs).toContain("/portal/settings");
  expect(nav.allAgencies).toBe(false);
});

it("a team MANAGER gets the switcher's agencies and the current agency, no bar", async () => {
  portalAuth.mockResolvedValue({ viewer: "team", userId: "m1", agencyId: "agA", teamRole: "MANAGER", canWrite: true });
  const tree = await render();
  expect(JSON.stringify(tree)).not.toContain("PortalTeamBar");
  const sidebar = propsOf(tree, "PortalSidebar")[0];
  expect(sidebar).toMatchObject({ showSignOut: false, team: { currentAgencyId: "agA", agencies: [{ id: "agA", name: "A" }, { id: "agB", name: "B" }] } });
  expect(portalNav(sidebar.navOptions as PortalNavOptions).allAgencies).toBe(true);
});

it("a team MEMBER gets the same team sidebar", async () => {
  portalAuth.mockResolvedValue({ viewer: "team", userId: "mb1", agencyId: "agA", teamRole: "MEMBER", canWrite: false });
  const tree = await render();
  const sidebar = propsOf(tree, "PortalSidebar")[0];
  expect(sidebar.team).toMatchObject({ currentAgencyId: "agA" });
  expect(portalNav(sidebar.navOptions as PortalNavOptions).allAgencies).toBe(true);
});
