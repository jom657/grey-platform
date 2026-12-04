jest.mock("@/lib/auth", () => ({ baseAuth: (fn: unknown) => fn }));

import { NextRequest } from "next/server";
import proxy from "@/proxy";

type Handler = (req: NextRequest & { auth?: { user?: { role?: string } } }) => Response | undefined | void;
const run = (path: string, role = "ADMIN") => {
  const req = new NextRequest(`http://localhost:3000${path}`) as NextRequest & { auth?: { user?: { role?: string } } };
  req.auth = { user: { role } };
  return (proxy as unknown as Handler)(req);
};

describe("proxy hides modules", () => {
  const OLD = process.env.PLATFORM_ENABLED_MODULES;
  afterEach(() => {
    if (OLD === undefined) delete process.env.PLATFORM_ENABLED_MODULES;
    else process.env.PLATFORM_ENABLED_MODULES = OLD;
  });

  it.each(["/plan", "/agents", "/agents/skills", "/analytics/billing", "/tools/photos", "/tools/vault",
    "/tools/video", "/tools/seo-utils", "/admin/departments", "/admin/integrations/crm", "/admin/api-keys", "/admin/api-docs"])(
    "404s %s for an ADMIN",
    (p) => {
      delete process.env.PLATFORM_ENABLED_MODULES;
      expect(run(p)?.status).toBe(404);
    },
  );

  it("leaves API routes reachable (shared with visible features)", () => {
    delete process.env.PLATFORM_ENABLED_MODULES;
    expect(run("/api/agents/chat")).toBeUndefined(); // agent chat is shared with the project AI tab, left reachable
  });

  it.each(["/automations", "/tools/lsa", "/admin/users"])("passes %s", (p) => {
    delete process.env.PLATFORM_ENABLED_MODULES;
    expect(run(p)).toBeUndefined();
  });

  it("passes a hidden page once its module is switched on", () => {
    process.env.PLATFORM_ENABLED_MODULES = "billing";
    expect(run("/plan")).toBeUndefined();
    expect(run("/agents")?.status).toBe(404);
  });
});

describe("proxy on client report links", () => {
  it.each(["ADMIN", "AGENCY", "MEMBER"])("sets no-store and noindex for %s and keeps the page reachable", (role) => {
    const res = run("/r/sometoken", role) as Response;
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("location")).toBeNull();
  });
  it("marks the request as a client surface so the layout can go neutral", () => {
    const res = run("/r/sometoken") as Response;
    expect(res.headers.get("x-middleware-request-x-client-surface")).toBe("1");
    expect(res.headers.get("x-middleware-override-headers")).toContain("x-client-surface");
  });
  it("does not mark other paths", () => {
    const res = run("/admin/users") as Response | undefined;
    expect(res?.headers?.get("x-middleware-request-x-client-surface") ?? null).toBeNull();
  });
  it("leaves other paths without those headers", () => {
    const res = run("/admin/users") as Response | undefined;
    expect(res?.headers?.get("Cache-Control") ?? null).toBeNull();
  });
});
