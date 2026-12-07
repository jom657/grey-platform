import { isPortalNavActive, portalNav } from "../portal-nav";

describe("portalNav", () => {
  it("is Clients then Analytics", () => {
    expect(portalNav().map(({ title, href }) => ({ title, href }))).toEqual([
      { title: "Clients", href: "/portal" },
      { title: "Analytics", href: "/portal/analytics" },
    ]);
    for (const item of portalNav()) expect(item.icon).toBeTruthy();
  });

  it("adds Tasks between Clients and Analytics only with tasks: true", () => {
    expect(portalNav({ tasks: true }).map((n) => n.href)).toEqual(["/portal", "/portal/tasks", "/portal/analytics"]);
    expect(portalNav({ tasks: false }).some((n) => n.title === "Tasks")).toBe(false);
    expect(portalNav().some((n) => n.title === "Tasks")).toBe(false);
    expect(isPortalNavActive("/portal/tasks", "/portal/tasks")).toBe(true);
    expect(isPortalNavActive("/portal", "/portal/tasks")).toBe(false);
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
