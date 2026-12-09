import { isPortalNavActive, portalNav } from "../portal-nav";

import { Briefcase, Megaphone } from "lucide-react";

const base = { features: [] as string[], viewer: "agency" as const, tasks: false };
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
    expect(portalNav({ ...base, features: ["tool:gbp", "tool:lsa"] }).tools).toEqual([]);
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

  it("names no platform", () => {
    expect(JSON.stringify(portalNav(base).main.map((n) => n.title)).toLowerCase()).not.toMatch(/magnet/);
  });
});
