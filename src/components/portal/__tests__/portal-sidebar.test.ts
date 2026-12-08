import { isPortalNavActive, portalNav } from "../portal-nav";

describe("portalNav", () => {
  it("is Clients then Analytics", () => {
    expect(portalNav().map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Clients", href: "/portal" },
      { title: "Analytics", href: "/portal/analytics" },
    ]);
    for (const item of portalNav()) expect(item.icon).toBeTruthy();
  });

  it("adds Accounts and Settings after the agency items for a team member who can manage", () => {
    const base = portalNav().map((n) => n.href);
    const team = portalNav({ team: { canManage: true } }).map(({ title, href }) => [title, href]);
    expect(team.slice(-2)).toEqual([["Accounts", "/portal/accounts"], ["Settings", "/portal/settings"]]);
    expect(team.slice(0, -2).map((t) => t[1])).toEqual(base);
    expect(portalNav({ team: { canManage: false } }).map((n) => n.href)).toEqual(base);
    expect(isPortalNavActive("/portal/accounts", "/portal/accounts/x")).toBe(true);
    expect(isPortalNavActive("/portal/settings", "/portal/settings")).toBe(true);
  });

  it("adds Projects between Clients and Analytics only with tasks: true", () => {
    expect(portalNav({ tasks: true }).map((n) => [n.title, n.href])).toEqual([
      ["Clients", "/portal"],
      ["Projects", "/portal/projects"],
      ["Analytics", "/portal/analytics"],
    ]);
    expect(portalNav({ tasks: false }).some((n) => n.title === "Projects")).toBe(false);
    expect(portalNav().some((n) => n.title === "Projects")).toBe(false);
    expect(portalNav({ tasks: true }).some((n) => n.title === "Tasks")).toBe(false);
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
    expect(JSON.stringify(portalNav().map((n) => n.title)).toLowerCase()).not.toMatch(/magnet/);
  });
});
