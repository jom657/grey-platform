import { agencyRouteDecision, portalTeamDecision } from "@/lib/platform/agency-routes";

describe("agencyRouteDecision (what an AGENCY user may reach)", () => {
  it.each([
    "/portal",
    "/portal/clients/1",
    "/start/abc",
    "/r/sometoken",
    "/api/auth/session",
    "/api/auth/callback/client-code",
    "/api/integrations/google/connect",
    "/api/integrations/google/oauth/callback",
    "/api/integrations/meta/agency/connect",
    "/api/integrations/meta/oauth/callback",
    "/api/agency-agents/chats/c1/events",
    "/login",
    "/client-login",
    "/_next/static/chunks/app.js",
    "/_next/image",
    "/favicon-32.png",
    "/favicon.ico",
    "/guide",
    "/guide/index.html",
    "/guide/img/team-health.jpg",
  ])("allows %s", (p) => {
    expect(agencyRouteDecision(p)).toBe("allow");
  });

  it.each(["/r", "/rx/abc", "/dashboard", "/projects/x", "/admin/agencies", "/admin/api-docs", "/", "/portalx", "/my-tasks", "/guidex"])("redirects page %s to the portal", (p) => {
    expect(agencyRouteDecision(p)).toBe("redirect");
  });

  it.each(["/api/ext/projects", "/api/files/a.png", "/api/mcp", "/api/upload", "/api/portalx", "/api/integrations/google/link", "/api/integrations/meta/connect", "/api/integrations/youtube/connect", "/api/integrations/google/connect/x", "/api/integrations/platform-google/connect", "/api/agency-agentsx", "/api/agent-mcp", "/api/team-mcp"])("forbids API %s", (p) => {
    expect(agencyRouteDecision(p)).toBe("forbid");
  });

  it("does not treat a dotted page path as a static file", () => {
    expect(agencyRouteDecision("/projects/a.b")).toBe("redirect");
    expect(agencyRouteDecision("/api/files/report.pdf")).toBe("forbid");
  });
});

describe("portalTeamDecision (team sessions on /portal)", () => {
  it.each(["ADMIN", "MANAGER", "MEMBER"])("%s passes with an agency picked", (role) => {
    expect(portalTeamDecision("/portal", { role }, "agency1")).toBe("pass");
    expect(portalTeamDecision("/portal/clients/x", { role }, "agency1")).toBe("pass");
  });

  it.each(["ADMIN", "MANAGER", "MEMBER"])("%s without an agency picked is sent to pick one", (role) => {
    expect(portalTeamDecision("/portal", { role }, undefined)).toBe("pick");
    expect(portalTeamDecision("/portal", { role }, null)).toBe("pick");
    expect(portalTeamDecision("/portal", { role }, "")).toBe("pick");
  });

  it("sends clients and signed-out visitors to sign-in", () => {
    expect(portalTeamDecision("/portal", { role: "CLIENT" }, "agency1")).toBe("signin");
    expect(portalTeamDecision("/portal", null, "agency1")).toBe("signin");
    expect(portalTeamDecision("/portal", undefined, undefined)).toBe("signin");
    expect(portalTeamDecision("/portal", { role: null }, "agency1")).toBe("signin");
  });

  it("opens nothing outside /portal", () => {
    for (const p of ["/", "/portalx", "/dashboard", "/api/portal", "/admin/agencies"]) {
      expect(portalTeamDecision(p, { role: "ADMIN" }, "agency1")).toBe("none");
      expect(portalTeamDecision(p, null, undefined)).toBe("none");
    }
  });
});

describe("the portal Content media route", () => {
  const path = "/portal/tools/content/media/post-1/featured";
  it("is open to agency sessions and to team viewers with an agency picked", () => {
    expect(agencyRouteDecision(path)).toBe("allow");
    expect(portalTeamDecision(path, { role: "MANAGER" }, "agA")).toBe("pass");
    expect(portalTeamDecision(path, { role: "MEMBER" }, null)).toBe("pick");
    expect(portalTeamDecision(path, { role: "CLIENT" }, "agA")).toBe("signin");
  });
});
