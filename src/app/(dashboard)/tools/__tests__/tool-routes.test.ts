/**
 * @jest-environment node
 */
// Routes behind the team tool overviews: an overview row opens /admin/agencies/<id>/tools/<tool>,
// which sets the switcher scope and redirects to that agency's portal tool page; the old team LSA
// leads pages (/tools/lsa/<id>, .../leads/<leadId>) redirect to the owning agency's portal pages.
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const userFindUnique = jest.fn();
const agencyFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique }, agency: { findUnique: agencyFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
const lsaClientRowFor = jest.fn();
jest.mock("@/lib/lsa/clients", () => ({ lsaClientRowFor: (id: string) => lsaClientRowFor(id) }));

import { AGENCY_SCOPE_COOKIE } from "@/lib/agencies/constants";
import { GET as openTool } from "../../admin/agencies/[agencyId]/tools/[tool]/route";
import { GET as oldLsaLeads } from "../lsa/[lsaCustomerId]/route";
import { GET as oldLsaLead } from "../lsa/[lsaCustomerId]/leads/[leadId]/route";

const session = (role: string) => ({ user: { id: "u1", role } });
const asTeam = (role: string) => {
  auth.mockResolvedValue(session(role));
  userFindUnique.mockResolvedValue({ role, isActive: true });
};
const location = (res: Response) => {
  const u = new URL(res.headers.get("location") ?? "");
  return u.pathname + u.search;
};
const scopeCookie = (res: Response) =>
  (res.headers.get("set-cookie") ?? "").includes(`${AGENCY_SCOPE_COOKIE}=`) ? res.headers.get("set-cookie") : null;

const open = (agencyId: string, tool: string, headers: Record<string, string> = {}) =>
  openTool(new Request(`http://localhost:3000/admin/agencies/${agencyId}/tools/${tool}`, { headers }), {
    params: Promise.resolve({ agencyId, tool }),
  });

beforeEach(() => {
  jest.clearAllMocks();
  agencyFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    ["agA", "agB"].includes(where.id) ? { id: where.id } : null,
  );
});

describe("GET /admin/agencies/<id>/tools/<tool>", () => {
  it.each(["ADMIN", "MANAGER"])("a team %s gets the scope cookie and lands on /portal/tools/<tool>", async (role) => {
    asTeam(role);
    for (const tool of ["gbp", "lsa", "content", "seo-fixes", "map-grids"]) {
      const res = await open("agB", tool);
      expect(res.status).toBe(307);
      expect(location(res)).toBe(`/portal/tools/${tool}`);
      expect(scopeCookie(res)).toContain(`${AGENCY_SCOPE_COOKIE}=agB`);
    }
  });

  it("a MEMBER is let through like the other open-agency routes (the portal is read-only for them)", async () => {
    asTeam("MEMBER");
    const res = await open("agA", "gbp");
    expect(location(res)).toBe("/portal/tools/gbp");
    expect(scopeCookie(res)).toContain(`${AGENCY_SCOPE_COOKIE}=agA`);
  });

  it("an unknown tool is 404, before anything else is read", async () => {
    asTeam("ADMIN");
    for (const tool of ["photos", "nope", "__proto__", "gbp%2F..%2Fx"]) {
      const res = await open("agA", tool);
      expect(res.status).toBe(404);
      expect(scopeCookie(res)).toBeNull();
    }
    expect(agencyFindUnique).not.toHaveBeenCalled();
  });

  it("an unknown agency is 404 with no cookie", async () => {
    asTeam("ADMIN");
    const res = await open("agZ", "gbp");
    expect(res.status).toBe(404);
    expect(scopeCookie(res)).toBeNull();
  });

  it("no session, an agency user or a client goes to /login with no cookie", async () => {
    auth.mockResolvedValue(null);
    expect(location(await open("agA", "gbp"))).toBe("/login");
    // auth() is null for AGENCY / CLIENT users; a stale token with one of those roles is refused too.
    for (const role of ["AGENCY", "CLIENT"]) {
      auth.mockResolvedValue(session(role));
      const res = await open("agA", "gbp");
      expect(location(res)).toBe("/login");
      expect(scopeCookie(res)).toBeNull();
    }
  });

  it("a prefetch gets the redirect without switching the agency", async () => {
    asTeam("ADMIN");
    const res = await open("agA", "gbp", { "next-router-prefetch": "1" });
    expect(location(res)).toBe("/portal/tools/gbp");
    expect(scopeCookie(res)).toBeNull();
  });
});

describe("old team LSA links", () => {
  const leads = (id: string) =>
    oldLsaLeads(new Request(`http://localhost:3000/tools/lsa/${id}`), { params: Promise.resolve({ lsaCustomerId: id }) });
  const lead = (id: string, leadId: string) =>
    oldLsaLead(new Request(`http://localhost:3000/tools/lsa/${id}/leads/${leadId}`), {
      params: Promise.resolve({ lsaCustomerId: id, leadId }),
    });

  beforeEach(() => {
    lsaClientRowFor.mockImplementation(async (id: string) =>
      id.replace(/\D/g, "") === "1112223333" ? { agencyId: "agB", lsaCustomerId: "111-222-3333" } : undefined,
    );
  });

  it("the leads page redirects to the owning agency's portal leads page, scope set", async () => {
    asTeam("MANAGER");
    const res = await leads("111-222-3333");
    expect(res.status).toBe(307);
    expect(location(res)).toBe("/portal/tools/lsa/111-222-3333");
    expect(scopeCookie(res)).toContain(`${AGENCY_SCOPE_COOKIE}=agB`);
  });

  it("a lead page redirects to the portal lead page", async () => {
    asTeam("ADMIN");
    const res = await lead("1112223333", "lead 1");
    expect(location(res)).toBe("/portal/tools/lsa/1112223333/leads/lead%201");
    expect(scopeCookie(res)).toContain(`${AGENCY_SCOPE_COOKIE}=agB`);
  });

  it("an id no client owns is 404", async () => {
    asTeam("ADMIN");
    expect((await leads("999")).status).toBe(404);
    expect((await lead("999", "L1")).status).toBe(404);
  });

  it("without a team session it goes to /login and never looks the id up", async () => {
    auth.mockResolvedValue(null);
    expect(location(await leads("111-222-3333"))).toBe("/login");
    expect(lsaClientRowFor).not.toHaveBeenCalled();
  });
});
