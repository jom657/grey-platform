/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const setAgencyScope = jest.fn(async (...args: [string | null]) => void args);
jest.mock("@/actions/agencies", () => ({ setAgencyScope: (id: string | null) => setAgencyScope(id) }));
const toastError = jest.fn();
jest.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));
jest.mock("next/navigation", () => ({ usePathname: () => "/portal", useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/components/shared/AgencySwitcher", () => ({ AgencySwitcher: function AgencySwitcher() { return createElement("i", null, "SWITCHER"); } }));
jest.mock("../PortalSignOut", () => ({ PortalSignOut: function PortalSignOut() { return createElement("i", null, "SIGNOUT"); } }));

import { PortalSidebar, goToAllAgencies } from "../PortalSidebar";
import { isPortalNavActive, portalNav, type PortalNavOptions } from "../portal-nav";

import { Briefcase, Megaphone } from "lucide-react";

const base = { features: [] as string[], viewer: "agency" as const, tasks: false, agents: false };
const flat = (n: ReturnType<typeof portalNav>) => [...n.main, ...n.tools, n.settings].map((i) => i.href);

describe("portalNav", () => {
  it("main is Clients then Analytics, with icons", () => {
    const nav = portalNav(base);
    expect(nav.main.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Clients", href: "/portal" },
      { title: "Analytics", href: "/portal/analytics" },
    ]);
    for (const item of [...nav.main, nav.settings]) expect(item.icon).toBeTruthy();
  });

  it("agency viewer gets Settings and no allAgencies", () => {
    const nav = portalNav(base);
    expect(nav.settings).toMatchObject({ title: "Settings", href: "/portal/settings" });
    expect(nav.allAgencies).toBe(false);
  });

  it("team viewer gets allAgencies and Settings", () => {
    const nav = portalNav({ ...base, viewer: "team" });
    expect(nav.allAgencies).toBe(true);
    expect(nav.settings.href).toBe("/portal/settings");
  });

  it("has no Accounts item", () => {
    for (const viewer of ["agency", "team"] as const) {
      expect(flat(portalNav({ ...base, viewer }))).not.toContain("/portal/accounts");
    }
  });

  it("tools lists only registry pages whose feature is on", () => {
    const toolPages = [
      { feature: "tool:gbp" as const, title: "Business Profile", href: "/portal/tools/gbp", icon: Briefcase },
      { feature: "tool:lsa" as const, title: "Local Services Ads", href: "/portal/tools/lsa", icon: Megaphone },
    ];
    expect(portalNav({ ...base, features: ["tool:gbp"], toolPages }).tools.map((t) => t.href)).toEqual(["/portal/tools/gbp"]);
    expect(portalNav({ ...base, features: [], toolPages }).tools).toEqual([]);
    expect(portalNav({ ...base, features: ["tool:content"], toolPages }).tools).toEqual([]);
  });

  it("the shipped registry has Business Profile, Local Services Ads, Content, SEO Fixes and Map grids, each shown only with its tool (a switched-off tool leaves the nav)", () => {
    expect(portalNav({ ...base, features: ["tool:gbp"] }).tools.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Business Profile", href: "/portal/tools/gbp" },
    ]);
    expect(portalNav({ ...base, features: ["tool:lsa"] }).tools.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Local Services Ads", href: "/portal/tools/lsa" },
    ]);
    expect(portalNav({ ...base, features: ["tool:content"] }).tools.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Content", href: "/portal/tools/content" },
    ]);
    expect(portalNav({ ...base, features: ["tool:seo-fixes"] }).tools.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "SEO Fixes", href: "/portal/tools/seo-fixes" },
    ]);
    expect(portalNav({ ...base, features: ["tool:map-grids"] }).tools.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Map grids", href: "/portal/tools/map-grids" },
    ]);
    expect(portalNav({ ...base, features: ["tool:gbp", "tool:lsa", "tool:content", "tool:seo-fixes", "tool:map-grids"] }).tools.map((t) => t.href)).toEqual([
      "/portal/tools/gbp",
      "/portal/tools/lsa",
      "/portal/tools/content",
      "/portal/tools/seo-fixes",
      "/portal/tools/map-grids",
    ]);
    expect(portalNav({ ...base, features: [] }).tools).toEqual([]);
  });

  it("adds Projects between Clients and Analytics only with tasks: true", () => {
    expect(portalNav({ ...base, tasks: true }).main.map((n) => [n.title, n.href])).toEqual([
      ["Clients", "/portal"],
      ["Projects", "/portal/projects"],
      ["Analytics", "/portal/analytics"],
    ]);
    expect(portalNav(base).main.some((n) => n.title === "Projects")).toBe(false);
  });

  it("marks Projects active on its pages and on the Tasks page", () => {
    for (const p of ["/portal/projects", "/portal/projects/x", "/portal/tasks", "/portal/tasks/abc"]) {
      expect(isPortalNavActive("/portal/projects", p)).toBe(true);
    }
    expect(isPortalNavActive("/portal/projects", "/portal/tasksx")).toBe(false);
    expect(isPortalNavActive("/portal/projects", "/portal")).toBe(false);
    expect(isPortalNavActive("/portal", "/portal/projects/x")).toBe(false);
  });

  it("marks Clients active for the list, a client page and Add from Google", () => {
    for (const p of ["/portal", "/portal/", "/portal/clients/abc", "/portal/add-clients"]) {
      expect(isPortalNavActive("/portal", p)).toBe(true);
      expect(isPortalNavActive("/portal/analytics", p)).toBe(false);
    }
  });

  it("marks Analytics active under /portal/analytics only", () => {
    expect(isPortalNavActive("/portal/analytics", "/portal/analytics")).toBe(true);
    expect(isPortalNavActive("/portal/analytics", "/portal/analytics/x")).toBe(true);
    expect(isPortalNavActive("/portal", "/portal/analytics")).toBe(false);
  });

  it("adds AI agents after Analytics only with agents: true", () => {
    expect(portalNav({ ...base, tasks: true, agents: true }).main.map((n) => [n.title, n.href])).toEqual([
      ["Clients", "/portal"],
      ["Projects", "/portal/projects"],
      ["Analytics", "/portal/analytics"],
      ["AI agents", "/portal/agents"],
    ]);
    expect(portalNav({ ...base, agents: true }).main.find((n) => n.href === "/portal/agents")?.icon).toBeTruthy();
    expect(flat(portalNav({ ...base, agents: false }))).not.toContain("/portal/agents");
    expect(flat(portalNav(base))).not.toContain("/portal/agents");
  });

  it("marks AI agents active on /portal/agents only", () => {
    expect(isPortalNavActive("/portal/agents", "/portal/agents")).toBe(true);
    expect(isPortalNavActive("/portal/agents", "/portal/agents/")).toBe(true);
    expect(isPortalNavActive("/portal", "/portal/agents")).toBe(false);
    expect(isPortalNavActive("/portal/analytics", "/portal/agents")).toBe(false);
    expect(isPortalNavActive("/portal/agents", "/portal/agentsx")).toBe(false);
  });

  it("names no platform", () => {
    expect(JSON.stringify(portalNav(base).main.map((n) => n.title)).toLowerCase()).not.toMatch(/magnet/);
  });
});

describe("PortalSidebar", () => {
  const html = (navOptions: PortalNavOptions, team?: { agencies: { id: string; name: string }[]; currentAgencyId: string }) =>
    renderToStaticMarkup(createElement(PortalSidebar, { brandName: "Bright Agency", logoUrl: null, showSignOut: !team, navOptions, team }));
  const agencyNav: PortalNavOptions = base;
  const teamNav: PortalNavOptions = { ...base, viewer: "team" };

  it("team: switcher and Team view in the header, All agencies link", () => {
    const out = html(teamNav, { agencies: [{ id: "a", name: "A" }], currentAgencyId: "a" });
    expect(out).toContain("SWITCHER");
    expect(out).toContain("Team view");
    expect(out).toContain("All agencies");
  });

  it("agency: brand in the header, no switcher, no All agencies", () => {
    const out = html(agencyNav);
    expect(out).toContain("Bright Agency");
    expect(out).not.toContain("SWITCHER");
    expect(out).not.toContain("Team view");
    expect(out).not.toContain("All agencies");
  });

  it("renders the AI agents link only with agents: true", () => {
    expect(html({ ...agencyNav, agents: true })).toContain('href="/portal/agents"');
    expect(html({ ...agencyNav, agents: true })).toContain("AI agents");
    expect(html(agencyNav)).not.toContain('href="/portal/agents"');
  });

  it("Tools heading only when there are tools", () => {
    expect(html(agencyNav)).not.toContain(">Tools<");
    const withTool: PortalNavOptions = {
      ...agencyNav,
      features: [...agencyNav.features, "tool:gbp"],
      toolPages: [{ feature: "tool:gbp", title: "Business Profile", href: "/portal/tools/gbp", icon: Briefcase }],
    };
    expect(html(withTool)).toContain(">Tools<");
  });

  it("All agencies clears the scope then goes to the agency list", async () => {
    const push = jest.fn();
    await goToAllAgencies(push);
    expect(setAgencyScope).toHaveBeenCalledWith(null);
    expect(push).toHaveBeenCalledWith("/admin/agencies");
    expect(setAgencyScope.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]);
  });

  it("a failed All agencies shows a toast and stays put instead of throwing to the error screen", async () => {
    const push = jest.fn();
    setAgencyScope.mockRejectedValueOnce(new Error("Forbidden"));
    await goToAllAgencies(push);
    expect(toastError).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
