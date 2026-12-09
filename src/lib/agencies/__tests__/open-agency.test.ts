// The team's old agency pages (/admin/agencies/[id], /clients/[id], /clients/[id]/report,
// /add-clients) are redirects into that agency's portal: portalPathFor maps the old path and
// query, openAgency checks a team session, sets the switcher cookie and redirects.
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const userFindUnique = jest.fn();
const agencyFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique }, agency: { findUnique: agencyFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { opensAgency } from "../constants";
import { agencyScopeCookieOptions, isPrefetchRequest, openAgency, portalPathFor } from "../open-agency";

const q = (s: string) => new URLSearchParams(s);

describe("portalPathFor", () => {
  it("maps the agency page to the portal home, keeping the query", () => {
    expect(portalPathFor("/admin/agencies/agA", q(""))).toBe("/portal");
    expect(portalPathFor("/admin/agencies/agA", q("tab=needs-setup"))).toBe("/portal?view=board&tab=needs-setup");
    expect(portalPathFor("/admin/agencies/agA", q("view=clients&tab=needs-setup&x=1"))).toBe("/portal?view=board&tab=needs-setup&x=1");
    expect(portalPathFor("/admin/agencies/agA", q("view=board&tab=all"))).toBe("/portal?view=board&tab=all");
    expect(portalPathFor("/admin/agencies/agA/", q(""))).toBe("/portal");
  });

  it("translates ?view=accounts and ?view=settings, keeping every other key (OAuth results too)", () => {
    expect(portalPathFor("/admin/agencies/agA", q("view=accounts"))).toBe("/portal/accounts");
    expect(portalPathFor("/admin/agencies/agA", q("view=settings"))).toBe("/portal/settings");
    // Agency-level Google / Meta sign-in results: the banner is on Accounts (AgencyHeader).
    expect(portalPathFor("/admin/agencies/agA", q("google=ok"))).toBe("/portal/accounts?google=ok");
    expect(portalPathFor("/admin/agencies/agA", q("meta=not_configured"))).toBe("/portal/accounts?meta=not_configured");
    expect(portalPathFor("/admin/agencies/agA", q("view=settings&google=ok"))).toBe("/portal/settings?google=ok");
    expect(portalPathFor("/admin/agencies/agA", q("view=accounts&meta=connected&x=1"))).toBe(
      "/portal/accounts?meta=connected&x=1",
    );
    expect(portalPathFor("/admin/agencies/agA", q("view=clients"))).toBe("/portal");
    expect(portalPathFor("/admin/agencies/agA", q("view=board"))).toBe("/portal?view=board");
  });

  it("maps a client page keeping tab, focus, workMonth, reportMonth and anything else", () => {
    expect(
      portalPathFor(
        "/admin/agencies/agA/clients/c1",
        q("tab=setup&focus=GOOGLE_GA&workMonth=2026-11&reportMonth=2026-10&other=1"),
      ),
    ).toBe("/portal/clients/c1?tab=setup&focus=GOOGLE_GA&workMonth=2026-11&reportMonth=2026-10&other=1");
    expect(portalPathFor("/admin/agencies/agA/clients/c1", q(""))).toBe("/portal/clients/c1");
  });

  it("carries agents=1 to the client page (it opens the AI agents sheet), and no other agents value", () => {
    expect(portalPathFor("/admin/agencies/agA/clients/c1", q("agents=1"))).toBe("/portal/clients/c1?agents=1");
    expect(portalPathFor("/admin/agencies/agA/clients/c1", q("tab=setup&agents=1"))).toBe("/portal/clients/c1?tab=setup&agents=1");
    expect(portalPathFor("/admin/agencies/agA/clients/c1", q("agents=<script>"))).toBe("/portal/clients/c1");
    expect(portalPathFor("/admin/agencies/agA/clients/c1", q("agents=2&agents=1"))).toBe("/portal/clients/c1");
    expect(portalPathFor("/admin/agencies/agA/clients/c1/report", q("agents=1&month=2026-11"))).toBe(
      "/portal/clients/c1/report?month=2026-11",
    );
  });

  it("maps the client report page keeping month and view", () => {
    expect(portalPathFor("/admin/agencies/agA/clients/c1/report", q("month=2026-11&view=analytics"))).toBe(
      "/portal/clients/c1/report?month=2026-11&view=analytics",
    );
  });

  it("maps add-clients keeping the Google result", () => {
    expect(portalPathFor("/admin/agencies/agA/add-clients", q("google=ok"))).toBe("/portal/add-clients?google=ok");
  });

  it("encodes the client id and falls back to the portal home for anything else", () => {
    expect(portalPathFor("/admin/agencies/agA/clients/a%2Fb", q(""))).toBe("/portal/clients/a%2Fb");
    expect(portalPathFor("/admin/agencies/agA/elsewhere", q("x=1"))).toBe("/portal");
  });
});

describe("openAgency", () => {
  const req = () => new Request("http://localhost:3000/admin/agencies/agA");
  const session = (id: string, role: string) => ({ user: { id, role } });

  beforeEach(() => {
    jest.clearAllMocks();
    agencyFindUnique.mockResolvedValue({ id: "agA" });
  });

  it("a team user: 307 to the portal path with the agency-scope cookie set like the switcher", async () => {
    auth.mockResolvedValue(session("u1", "MEMBER"));
    userFindUnique.mockResolvedValue({ role: "MEMBER", isActive: true });
    const res = await openAgency(req(), "agA", "/portal/clients/c1?tab=setup");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") ?? "").pathname + new URL(res.headers.get("location") ?? "").search).toBe(
      "/portal/clients/c1?tab=setup",
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^agency-scope=agA;/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=31536000/);
  });

  it("signed out, an agency user or a CLIENT (auth() is null for both) goes to /login with no cookie", async () => {
    auth.mockResolvedValue(null);
    const res = await openAgency(req(), "agA", "/portal");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(agencyFindUnique).not.toHaveBeenCalled();
  });

  it("a deactivated team user, or one whose role changed, goes to /login", async () => {
    auth.mockResolvedValue(session("u1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "ADMIN", isActive: false });
    expect(new URL((await openAgency(req(), "agA", "/portal")).headers.get("location") ?? "").pathname).toBe("/login");
    userFindUnique.mockResolvedValue({ role: "CLIENT", isActive: true });
    expect(new URL((await openAgency(req(), "agA", "/portal")).headers.get("location") ?? "").pathname).toBe("/login");
    userFindUnique.mockResolvedValue(null);
    expect(new URL((await openAgency(req(), "agA", "/portal")).headers.get("location") ?? "").pathname).toBe("/login");
  });

  it("an unknown agency is a 404 and sets no cookie", async () => {
    auth.mockResolvedValue(session("u1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "ADMIN", isActive: true });
    agencyFindUnique.mockResolvedValue(null);
    const res = await openAgency(req(), "nope", "/portal");
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a prefetch gets the same redirect but no cookie (an in-view link never switches the agency)", async () => {
    auth.mockResolvedValue(session("u1", "ADMIN"));
    userFindUnique.mockResolvedValue({ role: "ADMIN", isActive: true });
    for (const headers of [
      { "next-router-prefetch": "1" },
      { "next-router-segment-prefetch": "/_tree" },
      { "sec-purpose": "prefetch;prerender" },
      { purpose: "prefetch" },
    ] as Record<string, string>[]) {
      const res = await openAgency(new Request("http://localhost:3000/admin/agencies/agA", { headers }), "agA", "/portal");
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/portal");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    // A plain click still sets it.
    expect((await openAgency(req(), "agA", "/portal")).headers.get("set-cookie")).toMatch(/^agency-scope=agA;/);
  });

  it("isPrefetchRequest: only the prefetch headers count", () => {
    expect(isPrefetchRequest(new Request("http://x/", { headers: { rsc: "1" } }))).toBe(false);
    expect(isPrefetchRequest(new Request("http://x/"))).toBe(false);
    expect(isPrefetchRequest(new Request("http://x/", { headers: { "Sec-Purpose": "Prefetch" } }))).toBe(true);
  });

  it("a MEMBER lands on Accounts and Settings too (they render read-only for a MEMBER), keeping the query", async () => {
    auth.mockResolvedValue(session("u1", "MEMBER"));
    userFindUnique.mockResolvedValue({ role: "MEMBER", isActive: true });
    const res = await openAgency(req(), "agA", "/portal/accounts?google=ok");
    const loc = new URL(res.headers.get("location") ?? "");
    expect(loc.pathname + loc.search).toBe("/portal/accounts?google=ok");
    expect(res.headers.get("set-cookie")).toMatch(/^agency-scope=agA;/);
    const settings = await openAgency(req(), "agA", "/portal/settings?tab=team");
    const sLoc = new URL(settings.headers.get("location") ?? "");
    expect(sLoc.pathname + sLoc.search).toBe("/portal/settings?tab=team");
  });

  it("shares the cookie options with the switcher", () => {
    expect(agencyScopeCookieOptions()).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  });
});

describe("opensAgency (links that pass prefetch={false})", () => {
  it("matches the old team agency URLs only", () => {
    expect(opensAgency("/admin/agencies/agA")).toBe(true);
    expect(opensAgency("/admin/agencies/agA/clients/c1?focus=GOOGLE_GA")).toBe(true);
    expect(opensAgency("/admin/agencies")).toBe(false);
    expect(opensAgency("/portal/clients/c1")).toBe(false);
    expect(opensAgency(null)).toBe(false);
  });
});
