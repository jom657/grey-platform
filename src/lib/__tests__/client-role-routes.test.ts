/**
 * @jest-environment node
 */
// Task 13: end clients are view-only. A CLIENT session lands on /my-report; the old client area
// redirects there; /my-report refuses a client that is not the user's; client-login is neutral.
import { NextRequest, NextResponse } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// ── proxy behind a fake next-auth ───────────────────────────────────────────
jest.mock("@/lib/auth", () => ({
  baseAuth: (fn: (req: unknown) => Response | undefined) => (req: unknown) => {
    const response = fn(req) ?? NextResponse.next();
    return Promise.resolve(new Response(response.body, response));
  },
  auth: jest.fn(),
  clientAuth: jest.fn(),
}));

// ── page mocks ──────────────────────────────────────────────────────────────
const mockClients = [{ id: "c1", agencyId: "agA", businessName: "Acme" }];
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findMany: jest.fn(async () => mockClients.map((c) => ({ clientAccount: c }))) },
    agency: { findUnique: jest.fn(async () => ({ brandName: "Agency A", logoUrl: null, accentColor: "#0f6e6a" })) },
  },
}));
const mockReport = () => ({
  client: { name: "Acme" },
  agency: { brandName: "Agency A", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-10",
  months: ["2026-10"],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [],
  empty: true,
  goals: null,
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
});
const mockGetClientReport = jest.fn<Promise<ReturnType<typeof mockReport>>, unknown[]>(async () => mockReport());
// No month (or month=now) loads the live report; a past month loads that month's report.
const mockGetLiveClientReport = jest.fn<Promise<ReturnType<typeof mockReport>>, unknown[]>(async () => mockReport());
jest.mock("@/lib/reports/client-report", () => ({
  ...jest.requireActual("@/lib/reports/client-report"),
  getClientReport: (...a: unknown[]) => (mockGetClientReport as (...x: unknown[]) => unknown)(...a),
  getLiveClientReport: (...a: unknown[]) => mockGetLiveClientReport(...a),
}));
jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(), signOut: jest.fn() }));
jest.mock("@/actions/client-auth", () => ({ requestClientCode: jest.fn() }));
let surface = true;
jest.mock("@/lib/platform/client-surface", () => ({
  ...jest.requireActual("@/lib/platform/client-surface"),
  isClientSurface: async () => surface,
}));

import proxy from "@/proxy";
import { auth, clientAuth } from "@/lib/auth";
import { getPlatformBrand } from "@/lib/platform/brand";

type Handler = (req: NextRequest & { auth?: unknown }) => Promise<Response>;
const run = (path: string, role: string | null) => {
  const req = new NextRequest(`http://localhost:3000${path}`) as NextRequest & { auth?: unknown };
  req.auth = role ? { user: { role, id: "u1" } } : null;
  return (proxy as unknown as Handler)(req);
};

describe("proxy routing for CLIENT sessions", () => {
  it.each(["/projects/x", "/dashboard", "/my-tasks", "/profile", "/projects/x/tickets", "/"])(
    "redirects %s to /my-report",
    async (path) => {
      const res = await run(path, "CLIENT");
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/my-report");
    },
  );

  it.each(["/my-report", "/client-login", "/api/auth/signout", "/api/projects/x", "/r/tok", "/_next/static/a.js", "/favicon-32.png", "/images/x.png", "/fonts/a.woff2"])(
    "keeps %s reachable",
    async (path) => {
      const res = await run(path, "CLIENT");
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it("still redirects a path that only looks like an allowed one", async () => {
    const res = await run("/my-reportx", "CLIENT");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/my-report");
  });

  it("marks /my-report and /client-login as client surfaces", async () => {
    for (const path of ["/my-report", "/client-login"]) {
      const res = await run(path, "CLIENT");
      expect(res.headers.get("x-middleware-request-x-client-surface")).toBe("1");
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    }
  });

  it.each(["ADMIN", "MANAGER", "MEMBER"])("leaves %s routing alone", async (role) => {
    for (const path of ["/projects/x", "/dashboard", "/my-report"]) {
      const res = await run(path, role);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("keeps the AGENCY fence as it was", async () => {
    const res = await run("/projects/x", "AGENCY");
    expect(new URL(res.headers.get("location")!).pathname).toBe("/portal");
    expect((await run("/portal", "AGENCY")).status).toBe(200);
  });

  it("leaves a signed-out visitor alone", async () => {
    expect((await run("/projects/x", null)).status).toBe(200);
  });
});

describe("/my-report", () => {
  const authMock = auth as jest.Mock;
  const clientAuthMock = clientAuth as jest.Mock;
  beforeEach(() => {
    mockGetClientReport.mockClear();
    mockGetLiveClientReport.mockClear();
    // I4: auth() is null for CLIENT; the page reads the client through clientAuth().
    authMock.mockResolvedValue(null);
    clientAuthMock.mockResolvedValue({ userId: "u1" });
  });
  const page = async (sp: Record<string, string>) => {
    const mod = await import("@/app/(client)/my-report/page");
    return mod.default({ searchParams: Promise.resolve(sp) });
  };

  it("answers 404 for a client that is not the user's, and reads nothing", async () => {
    await expect(page({ client: "someone-elses" })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockGetClientReport).not.toHaveBeenCalled();
    expect(mockGetLiveClientReport).not.toHaveBeenCalled();
  });

  it("reads the user's own client with the agency id of the client row", async () => {
    await page({ client: "c1" });
    expect(mockGetLiveClientReport).toHaveBeenCalledWith("agA", "c1");
  });

  it("renders the only client's report without a query, on this month so far", async () => {
    await page({});
    expect(mockGetLiveClientReport).toHaveBeenCalledWith("agA", "c1");
    expect(mockGetClientReport).not.toHaveBeenCalled();
  });

  it("a past month reads that month's report", async () => {
    await page({ client: "c1", month: "2026-10" });
    expect(mockGetClientReport).toHaveBeenCalledWith("agA", "c1", expect.stringMatching(/^\d{4}-\d{2}$/));
    expect(mockGetLiveClientReport).not.toHaveBeenCalled();
  });

  it("a rendered report offers sign-out; one client gets no picker link and no brand", async () => {
    const html = renderToStaticMarkup((await page({})) as React.ReactElement);
    expect(html).toContain("Sign out");
    expect(html).not.toContain("Choose another report");
    expect(html).not.toContain(getPlatformBrand().name);
    expect(html).not.toMatch(/#F40300|#A80000/i);
  });

  it("with several clients, a rendered report links back to the picker", async () => {
    mockClients.push({ id: "c2", agencyId: "agA", businessName: "Beta" });
    try {
      const html = renderToStaticMarkup((await page({ client: "c2" })) as React.ReactElement);
      expect(html).toContain("Sign out");
      expect(html).toContain('href="/my-report"');
      expect(html).toContain("Choose another report");
    } finally {
      mockClients.pop();
    }
  });

  it("sends a non-CLIENT user home", async () => {
    clientAuthMock.mockResolvedValue(null);
    authMock.mockResolvedValue({ user: { id: "u2", role: "MEMBER" } });
    await expect(page({})).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    authMock.mockResolvedValue(null);
    await expect(page({})).rejects.toThrow("NEXT_REDIRECT:/client-login");
  });

  it("sends a deactivated (or id-less) CLIENT to /client-login and reads nothing", async () => {
    // clientAuth() re-reads the user and is null for an inactive client; auth() is null for CLIENT.
    clientAuthMock.mockResolvedValue(null);
    authMock.mockResolvedValue(null);
    await expect(page({})).rejects.toThrow("NEXT_REDIRECT:/client-login");
    expect(mockGetClientReport).not.toHaveBeenCalled();
  });

  it("with no clients says so and shows no brand", async () => {
    mockClients.length = 0;
    try {
      const html = renderToStaticMarkup((await page({})) as React.ReactElement);
      expect(html).toContain("No report yet. Ask your agency.");
      expect(html).not.toContain(getPlatformBrand().name);
    } finally {
      mockClients.push({ id: "c1", agencyId: "agA", businessName: "Acme" });
    }
  });
});

describe("client-login look", () => {
  const BANNED = [getPlatformBrand().name, "Agency SEO", "Magnet", "Reporting CEO", "team.marketing", "MagnetOS"];
  const { auth: authFn, clientAuth: clientAuthFn } = jest.requireMock("@/lib/auth") as { auth: jest.Mock; clientAuth: jest.Mock };
  beforeEach(() => clientAuthFn.mockResolvedValue(null));
  const prevSecret = process.env.AUTH_SECRET;
  beforeAll(() => {
    process.env.AUTH_SECRET = "test-secret-for-brand-links";
  });
  afterAll(() => {
    if (prevSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevSecret;
  });
  afterEach(() => {
    surface = true;
  });
  const renderLogin = async (sp: Record<string, string>) => {
    const { default: Page } = await import("@/app/(auth)/client-login/page");
    const { default: Layout } = await import("@/app/(auth)/layout");
    const body = await Page({ searchParams: Promise.resolve(sp) });
    return renderToStaticMarkup(await Layout({ children: body }));
  };

  it("without a brand token has no platform names, no /login link and no primary-red submit", async () => {
    authFn.mockResolvedValue(null);
    const html = await renderLogin({});
    for (const name of BANNED) expect(html).not.toContain(name);
    expect(html).not.toContain('href="/login"');
    const submit = /<button[^>]*type="submit"[^>]*>/.exec(html)![0];
    expect(submit).not.toMatch(/brand-gradient|bg-primary|bg-destructive/);
    expect(html).toContain("--client-accent:#334155");
    expect(html).not.toContain("brand-gradient");
  });

  it("with a valid brand token wears the agency accent", async () => {
    authFn.mockResolvedValue(null);
    const { signBrandToken } = jest.requireActual("@/lib/platform/brand-link");
    const html = await renderLogin({ email: "a@b.co", b: signBrandToken("agA", "a@b.co") });
    expect(html).toContain("--client-accent:#0f6e6a");
    expect(html).not.toContain("--client-accent:#334155");
    expect(html).not.toContain('href="/login"');
  });

  it("uses plain sentence-case copy for clients and agency staff alike", async () => {
    authFn.mockResolvedValue(null);
    const { signBrandToken } = jest.requireActual("@/lib/platform/brand-link");
    const variants: Record<string, string>[] = [{}, { email: "a@b.co", b: signBrandToken("agA", "a@b.co") }];
    for (const sp of variants) {
      const html = await renderLogin(sp);
      expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/);
      expect(html).toContain("Enter your email and we&#x27;ll send you a 6-digit sign-in code.");
      for (const old of ["Client sign-in", "No passwords", "just easy access", "CLIENT PORTAL"]) expect(html).not.toContain(old);
    }
  });

  it("falls back to neutral when the agency accent is not a colour", async () => {
    authFn.mockResolvedValue(null);
    const prisma = jest.requireMock("@/lib/prisma").default;
    prisma.agency.findUnique.mockResolvedValueOnce({ brandName: "Agency A", logoUrl: null, accentColor: "red;}x" });
    const { signBrandToken } = jest.requireActual("@/lib/platform/brand-link");
    const html = await renderLogin({ email: "a@b.co", b: signBrandToken("agA", "a@b.co") });
    expect(html).toContain("--client-accent:#334155");
    expect(html).not.toContain("red;}x");
  });

  it("sends a signed-in CLIENT to /my-report and others to /dashboard", async () => {
    const { default: Page } = await import("@/app/(auth)/client-login/page");
    clientAuthFn.mockResolvedValue({ userId: "u1" });
    authFn.mockResolvedValue(null);
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT:/my-report");
    clientAuthFn.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "u2", role: "MEMBER" } });
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });

  it("keeps the platform layout off a normal sign-in page", async () => {
    surface = false;
    const { default: Layout } = await import("@/app/(auth)/layout");
    const html = renderToStaticMarkup(await Layout({ children: createElement("div") }));
    expect(html).toContain(getPlatformBrand().name);
  });
});
