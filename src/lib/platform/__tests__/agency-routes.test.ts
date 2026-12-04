import { agencyRouteDecision } from "@/lib/platform/agency-routes";

describe("agencyRouteDecision (what an AGENCY user may reach)", () => {
  it.each([
    "/portal",
    "/portal/clients/1",
    "/start/abc",
    "/r/sometoken",
    "/api/auth/session",
    "/api/auth/callback/client-code",
    "/login",
    "/client-login",
    "/_next/static/chunks/app.js",
    "/_next/image",
    "/favicon-32.png",
    "/favicon.ico",
  ])("allows %s", (p) => {
    expect(agencyRouteDecision(p)).toBe("allow");
  });

  it.each(["/r", "/rx/abc", "/dashboard", "/projects/x", "/admin/agencies", "/", "/portalx", "/my-tasks"])("redirects page %s to the portal", (p) => {
    expect(agencyRouteDecision(p)).toBe("redirect");
  });

  it.each(["/api/ext/projects", "/api/files/a.png", "/api/mcp", "/api/upload", "/api/portalx"])("forbids API %s", (p) => {
    expect(agencyRouteDecision(p)).toBe("forbid");
  });

  it("does not treat a dotted page path as a static file", () => {
    expect(agencyRouteDecision("/projects/a.b")).toBe("redirect");
    expect(agencyRouteDecision("/api/files/report.pdf")).toBe("forbid");
  });
});
