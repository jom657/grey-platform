// What next-auth really does around the proxy handler (node_modules/next-auth/lib/index.js,
// handleAuth): the handler's answer, or a bare NextResponse.next(), is copied into a plain Response
// and the session's set-cookie headers are appended. The client-surface mark must survive that.
import { NextRequest, NextResponse } from "next/server";

let forced: Response | null = null;
jest.mock("@/lib/auth", () => ({
  baseAuth: (fn: (req: unknown) => Response | undefined) => (req: unknown) => {
    const response = forced ?? fn(req) ?? NextResponse.next();
    const final = new Response(response.body, response);
    final.headers.append("set-cookie", "authjs.session-token=abc; Path=/; HttpOnly");
    return Promise.resolve(final);
  },
}));

import proxy from "@/proxy";

type Handler = (req: NextRequest & { auth?: unknown }) => Promise<Response>;
const run = (path: string, role = "MEMBER", headers: Record<string, string> = {}) => {
  const req = new NextRequest(`http://localhost:3000${path}`, { headers }) as NextRequest & { auth?: unknown };
  req.auth = { user: { role } };
  return (proxy as unknown as Handler)(req);
};

afterEach(() => {
  forced = null;
});

describe("proxy on /r/ behind next-auth", () => {
  it.each(["MEMBER", "AGENCY"])("forwards the client-surface request header for %s", async (role) => {
    const res = await run("/r/sometoken", role, { cookie: "a=b" });
    expect(res.headers.get("x-middleware-request-x-client-surface")).toBe("1");
    expect(res.headers.get("x-middleware-override-headers")).toContain("x-client-surface");
    // The other request headers are kept, not dropped by the override list.
    expect(res.headers.get("x-middleware-override-headers")).toContain("cookie");
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("keeps next-auth's session cookies", async () => {
    const res = await run("/r/sometoken");
    expect(res.headers.getSetCookie()).toEqual(["authjs.session-token=abc; Path=/; HttpOnly"]);
  });

  it("passes a redirect through untouched (no override, same location and cookies)", async () => {
    forced = NextResponse.redirect("http://localhost:3000/client-login");
    const res = await run("/r/sometoken");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/client-login");
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual(["authjs.session-token=abc; Path=/; HttpOnly"]);
  });

  it.each([undefined, "AGENCY", "CLIENT"])("/access/x is a client surface with no-store and noindex (%s)", async (role) => {
    const req = new NextRequest("http://localhost:3000/access/x") as NextRequest & { auth?: unknown };
    req.auth = role ? { user: { role } } : null;
    const res = await (proxy as unknown as Handler)(req);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-request-x-client-surface")).toBe("1");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it.each([undefined, "AGENCY", "CLIENT", "MEMBER"])("/join/x is allowed, no-store and noindex (%s)", async (role) => {
    const req = new NextRequest("http://localhost:3000/join/x") as NextRequest & { auth?: unknown };
    req.auth = role ? { user: { role } } : null;
    const res = await (proxy as unknown as Handler)(req);
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("does not mark other paths, and a hand-sent mark on them changes nothing", async () => {
    const res = await run("/admin/users", "ADMIN", { "x-client-surface": "1" });
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
    expect(res.headers.get("Cache-Control")).toBeNull();
  });
});
