import { fakeToolDb } from "@/lib/tool-pages/__tests__/fake-content-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
let fake: ReturnType<typeof fakeToolDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return fake.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => fake.scoped(id) }));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const startSeoScan = jest.fn();
jest.mock("@/lib/seo-autopilot/scan", () => ({ startSeoScan: (...a: unknown[]) => startSeoScan(...a) }));
const verifyDoneFix = jest.fn();
jest.mock("@/lib/seo-autopilot/followups", () => ({ verifyDoneFix: (...a: unknown[]) => verifyDoneFix(...a) }));
const reconcileAfterFix = jest.fn();
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix: (...a: unknown[]) => reconcileAfterFix(...a) }));
const seoFixBaseline = jest.fn();
const loadGscScope = jest.fn();
jest.mock("@/lib/seo-autopilot/baseline", () => ({ seoFixBaseline: (...a: unknown[]) => seoFixBaseline(...a) }));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: (...a: unknown[]) => loadGscScope(...a) }));

import * as portalSeo from "../portal-tools/seo-fixes";
import { SCAN_STALE_MS } from "@/lib/seo-autopilot/constants";
import { seoFixesCounts } from "@/lib/tool-pages/seo-fixes";
import {
  getPortalSeoFix,
  getPortalSeoFixesPage,
  markPortalSeoFixDone,
  reopenPortalSeoFix,
  runPortalSeoScanNow,
  setPortalSeoFixEnabled,
  skipPortalSeoFix,
} from "../portal-tools/seo-fixes";

const A = "agA";
const B = "agB";
const GREY = "info@team.marketing";
const NOT_FOUND = { ok: false, message: "Not found" };
const READ_ONLY = { ok: false, message: "Only admins and managers can change this" };
const FEATURE_OFF = { ok: false, message: "SEO Fixes isn't turned on for your agency." };
const AUTOMATION_OFF = { ok: false, message: "Automatic runs are off for your plan." };
const ALREADY = { ok: false, message: "Already handled" };
const ON = ["tool:seo-fixes", "automation:seo-autopilot"];
const NEXT_RUN = new Date("2026-12-14T18:00:00Z");

const fix = (over: Row): Row => ({
  scanId: "s1",
  type: "TITLE_META",
  status: "OPEN",
  pageUrl: "https://a.example/drains",
  pageUrlRaw: "https://a.example/drains",
  query: "drain cleaning",
  evidence: { queries: [{ query: "drain cleaning", position: 4, ctr: 0.01, expectedCtr: 0.05, impressions: 900 }] },
  current: { title: "Old" },
  draft: { title: "New", metaDescription: "m".repeat(140) },
  history: [],
  expectedGain: 10,
  gainLabel: null,
  plugin: null,
  skipReason: null,
  skipNote: null,
  doneAt: null,
  liveCheck: null,
  liveCheckTries: 0,
  baseline: null,
  result: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  ...over,
});

let t: Record<string, Row[]>;
function tables(): Record<string, Row[]> {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: [...ON] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: [...ON, "run:seo-fixes"] },
    ],
    automation: [{ id: "auto-seo", key: "seo-autopilot", enabled: true, nextRunAt: NEXT_RUN }],
    clientAccount: [
      { id: "cA", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cA2", agencyId: A, businessName: "Alpha Two", status: "ACTIVE" },
      { id: "cAx", agencyId: A, businessName: "Alpha Gone", status: "CANCELLED" },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE" },
    ],
    clientDataSource: [
      { id: "dsA", clientAccountId: "cA", service: "GOOGLE_GSC" },
      { id: "dsAx", clientAccountId: "cAx", service: "GOOGLE_GSC" },
      { id: "dsB", clientAccountId: "cB", service: "GOOGLE_GSC" },
      { id: "dsA2", clientAccountId: "cA2", service: "GOOGLE_GA" },
    ],
    clientDataSourceId: [
      { id: "i1", dataSourceId: "dsA", service: "GOOGLE_GSC", externalId: "sc-domain:a.example", active: true, releasedAt: null },
      { id: "i2", dataSourceId: "dsAx", service: "GOOGLE_GSC", externalId: "sc-domain:x.example", active: true, releasedAt: null },
      { id: "i3", dataSourceId: "dsB", service: "GOOGLE_GSC", externalId: "sc-domain:b.example", active: true, releasedAt: null },
      { id: "i4", dataSourceId: "dsA2", service: "GOOGLE_GA", externalId: "123", active: true, releasedAt: null },
    ],
    seoFixConfig: [{ id: "cfgA", clientAccountId: "cA", enabled: true, cap: 7, lastScanAt: new Date("2026-12-08T18:00:00Z"), unreadablePages: 0 }],
    seoScan: [
      {
        id: "s1", clientAccountId: "cA", kind: "SCAN", status: "FAILED", startedAt: new Date("2026-12-08T18:00:00Z"),
        message: `Sidecar refused: Gmail ${GREY} invalid_grant`,
      },
    ],
    seoFix: [
      fix({ id: "fA", clientAccountId: "cA", history: [{ draft: {}, replacedAt: "2026-12-02", note: `ask ${GREY}` }] }),
      fix({ id: "fAs", clientAccountId: "cA", status: "SKIPPED", skipReason: "WRONG_SERVICE", pageUrl: "https://a.example/x", pageUrlRaw: "https://a.example/x", updatedAt: new Date("2026-12-03T00:00:00Z") }),
      fix({ id: "fAd", clientAccountId: "cA", status: "DONE", liveCheck: "LIVE", doneAt: new Date("2026-12-04T00:00:00Z"), pageUrl: "https://a.example/y", pageUrlRaw: "https://a.example/y", updatedAt: new Date("2026-12-04T00:00:00Z") }),
      fix({ id: "fAx", clientAccountId: "cAx" }),
      fix({ id: "fAxs", clientAccountId: "cAx", status: "SKIPPED" }),
      fix({ id: "fB", clientAccountId: "cB" }),
    ],
    portalRunNow: [],
  };
}

const asAgency = (agencyId: string) =>
  portalAuth.mockResolvedValue({ viewer: "agency", userId: `u-${agencyId}`, agencyId, agencyRole: "OWNER", canWrite: true });
const asTeam = (role: "ADMIN" | "MANAGER" | "MEMBER", agencyId = A) =>
  portalAuth.mockResolvedValue({ viewer: "team", userId: `t-${role}`, agencyId, teamRole: role, canWrite: role !== "MEMBER" });
const features = (agencyId: string, f: string[]) => {
  t.agency.find((a) => a.id === agencyId)!.features = f;
};
const theFix = (id: string) => t.seoFix.find((f) => f.id === id)!;

beforeEach(() => {
  jest.clearAllMocks();
  t = tables();
  fake = fakeToolDb(t);
  asAgency(A);
  startSeoScan.mockResolvedValue({ ok: true, message: "Scan started. It can take a few minutes; this page updates when it's done." });
  verifyDoneFix.mockResolvedValue(undefined);
  reconcileAfterFix.mockResolvedValue(undefined);
  seoFixBaseline.mockResolvedValue({ clicks: 1 });
  loadGscScope.mockResolvedValue({ siteUrl: "sc-domain:a.example" });
});

const writes: [string, () => Promise<unknown>][] = [
  ["mark done", () => markPortalSeoFixDone("fA")],
  ["skip", () => skipPortalSeoFix("fA", "WRONG_SERVICE", "")],
  ["reopen", () => reopenPortalSeoFix("fAs")],
  ["switch weekly scan", () => setPortalSeoFixEnabled("cA", false)],
  ["run now", () => runPortalSeoScanNow("cA")],
];

const untouched = () => {
  expect(theFix("fA").status).toBe("OPEN");
  expect(theFix("fAs").status).toBe("SKIPPED");
  expect(t.seoFixConfig[0]).toMatchObject({ enabled: true, cap: 7 });
  expect(startSeoScan).not.toHaveBeenCalled();
  expect(verifyDoneFix).not.toHaveBeenCalled();
  expect(t.portalRunNow).toEqual([]);
};

describe.each(writes)("%s", (_name, fn) => {
  it("agency B can't touch agency A's record: Not found, nothing changes", async () => {
    asAgency(B);
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    untouched();
    expect(seoFixBaseline).not.toHaveBeenCalled();
  });

  it("MEMBER is refused", async () => {
    asTeam("MEMBER");
    await expect(fn()).resolves.toEqual(READ_ONLY);
    untouched();
  });

  it("is refused when tool:seo-fixes is off", async () => {
    features(A, ["automation:seo-autopilot", "run:seo-fixes"]);
    await expect(fn()).resolves.toEqual(FEATURE_OFF);
    untouched();
  });
});

describe("the agency's own cancelled client is Not found", () => {
  it.each([
    ["mark done", () => markPortalSeoFixDone("fAx")],
    ["skip", () => skipPortalSeoFix("fAx", "WRONG_SERVICE")],
    ["reopen", () => reopenPortalSeoFix("fAxs")],
    ["switch", () => setPortalSeoFixEnabled("cAx", false)],
    ["run now", () => runPortalSeoScanNow("cAx")],
  ] as [string, () => Promise<unknown>][])("%s", async (_n, fn) => {
    await expect(fn()).resolves.toEqual(NOT_FOUND);
    expect(theFix("fAx").status).toBe("OPEN");
    expect(theFix("fAxs").status).toBe("SKIPPED");
    expect(startSeoScan).not.toHaveBeenCalled();
  });

  it("reads", async () => {
    expect(await getPortalSeoFix("fAx")).toBeNull();
    const page = (await getPortalSeoFixesPage("clients")) as any;
    expect(page.data.clients.items.map((r: Row) => r.clientAccountId)).toEqual(["cA", "cA2"]);
  });
});

describe("fixes", () => {
  it("agency B can't skip A's fix, even with its own feature and a valid reason", async () => {
    asAgency(B);
    expect(await skipPortalSeoFix("fA", "CLIENT_SAID_NO", "no")).toEqual(NOT_FOUND);
    expect(theFix("fA")).toMatchObject({ status: "OPEN", skipReason: null });
    expect(await getPortalSeoFix("fA")).toBeNull();
  });

  it("mark done, skip and reopen go through the agency's own db; Mark done stores a baseline from the store, resolved through the tenant db", async () => {
    expect(await markPortalSeoFixDone("fA")).toEqual({ ok: true, message: "Marked done. We'll check the page and report the results in about 5 weeks." });
    expect(theFix("fA")).toMatchObject({ status: "DONE", doneById: `u-${A}`, liveCheck: "PENDING" });
    expect(theFix("fA").baseline).toEqual({ clicks: 1 });
    expect(seoFixBaseline).toHaveBeenCalledTimes(1);
    expect(seoFixBaseline.mock.calls[0][0]).toMatchObject({ id: "fA", clientAccountId: "cA" });
    expect(seoFixBaseline.mock.calls[0][1]).toBe(fake.scoped(A));
    expect(verifyDoneFix).toHaveBeenCalledWith("fA");
    expect(await reopenPortalSeoFix("fAs")).toEqual({ ok: true, message: "Reopened." });
    expect(theFix("fAs").status).toBe("OPEN");
    expect(await skipPortalSeoFix("fAs", "OTHER", "")).toEqual({ ok: false, message: "Add a short note for Other." });
    expect(await skipPortalSeoFix("fAs", "OTHER", "Owner prefers the old title")).toMatchObject({ ok: true });
    expect(theFix("fAs")).toMatchObject({ status: "SKIPPED", skipReason: "OTHER", skipNote: "Owner prefers the old title" });
  });

  it("a second decision on the same fix is Already handled", async () => {
    expect((await markPortalSeoFixDone("fA")).ok).toBe(true);
    expect(await markPortalSeoFixDone("fA")).toEqual(ALREADY);
    expect(await skipPortalSeoFix("fA", "WRONG_SERVICE")).toEqual(ALREADY);
    expect(await reopenPortalSeoFix("fA")).toEqual(ALREADY);
    const d = fake.scoped(A) as any;
    d.seoFix.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await reopenPortalSeoFix("fAs")).toEqual(ALREADY);
  });

  it("a bad id or reason is refused without a write", async () => {
    expect(await markPortalSeoFixDone("")).toEqual(NOT_FOUND);
    expect(await skipPortalSeoFix("fA", "NOPE" as never)).toEqual({ ok: false, message: "Pick a reason." });
    expect(theFix("fA").status).toBe("OPEN");
  });
});

describe("weekly scan switch", () => {
  it("switches enabled only; the cap isn't writable from the portal", async () => {
    expect(await setPortalSeoFixEnabled("cA", false)).toEqual({ ok: true, message: "Saved." });
    expect(t.seoFixConfig[0]).toMatchObject({ enabled: false, cap: 7 });
    expect(await setPortalSeoFixEnabled("cA", { enabled: true, cap: 20 } as never)).toEqual({ ok: false, message: "Choose on or off." });
    expect(t.seoFixConfig[0]).toMatchObject({ enabled: false, cap: 7 });
    expect(await setPortalSeoFixEnabled("cA2", false)).toMatchObject({ ok: true });
    expect(t.seoFixConfig.find((c) => c.clientAccountId === "cA2")).toMatchObject({ enabled: false });
    expect(t.seoFixConfig.find((c) => c.clientAccountId === "cA2")!.cap).toBeUndefined();
  });

  it("no portal action writes the cap or the daily run limit", () => {
    const names = Object.keys(portalSeo);
    expect(names.filter((n) => /cap|limit|config/i.test(n))).toEqual([]);
    expect(names.sort()).toEqual(
      [
        "getPortalSeoFix",
        "getPortalSeoFixesPage",
        "markPortalSeoFixDone",
        "reopenPortalSeoFix",
        "runPortalSeoScanNow",
        "setPortalSeoFixEnabled",
        "skipPortalSeoFix",
      ].sort(),
    );
  });
});

describe("Run now", () => {
  const GO = [...ON, "run:seo-fixes"];
  const none = () => {
    expect(startSeoScan).not.toHaveBeenCalled();
    expect(t.portalRunNow).toEqual([]);
  };

  it("starts a MANUAL scan for an agency with run:seo-fixes, takes the day's run, shows the plain message", async () => {
    features(A, GO);
    t.seoFixConfig[0].enabled = true;
    expect(await runPortalSeoScanNow("cA")).toEqual({
      ok: true,
      message: "Scan started. It can take a few minutes; this page updates when it's done.",
    });
    expect(startSeoScan).toHaveBeenCalledWith({ clientAccountId: "cA", trigger: "MANUAL", userId: `u-${A}` });
    expect(t.portalRunNow).toHaveLength(1);
    expect(loadGscScope).toHaveBeenCalledWith("cA", fake.scoped(A));
  });

  it("a second agency run within 24 h says run again; team viewers are unlimited", async () => {
    features(A, GO);
    await runPortalSeoScanNow("cA");
    const again = (await runPortalSeoScanNow("cA")) as { ok: boolean; message: string };
    expect(again.ok).toBe(false);
    expect(again.message).toMatch(/again/i);
    expect(startSeoScan).toHaveBeenCalledTimes(1);
    asTeam("ADMIN");
    expect((await runPortalSeoScanNow("cA")).ok).toBe(true);
    expect((await runPortalSeoScanNow("cA")).ok).toBe(true);
    expect(t.portalRunNow).toHaveLength(1);
  });

  it("an agency without run:seo-fixes is refused", async () => {
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: "Ask your account manager to run this." });
    none();
  });

  it("refused when automation:seo-autopilot is off; fixes still work", async () => {
    features(A, ["tool:seo-fixes", "run:seo-fixes"]);
    expect(await runPortalSeoScanNow("cA")).toEqual(AUTOMATION_OFF);
    none();
    const page = (await getPortalSeoFixesPage()) as any;
    expect(page).toMatchObject({ featureOn: true, automationOff: true, canRunNow: false, tab: "review" });
    expect((await markPortalSeoFixDone("fA")).ok).toBe(true);
    const clients = (await getPortalSeoFixesPage("clients")) as any;
    expect(clients.data.clients.items.every((r: Row) => r.next === null)).toBe(true);
  });

  it("no Search Console: plain refusal, no run taken", async () => {
    features(A, GO);
    loadGscScope.mockResolvedValue(null);
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: "Search Console isn't linked for this client yet." });
    none();
  });

  it("weekly switch off: refused, no run taken", async () => {
    features(A, GO);
    t.seoFixConfig[0].enabled = false;
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: "Turn SEO Fixes on for this client first." });
    none();
  });

  it("a scan already RUNNING: refused, no run taken", async () => {
    features(A, GO);
    t.seoScan.push({ id: "s2", clientAccountId: "cA", kind: "SCAN", status: "RUNNING", startedAt: new Date() });
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: "A scan is already running." });
    none();
  });

  it("a stale RUNNING scan (dead after a restart) or a running regenerate doesn't block Run now", async () => {
    features(A, GO);
    t.seoScan.push({ id: "s3", clientAccountId: "cA", kind: "SCAN", status: "RUNNING", startedAt: new Date(Date.now() - SCAN_STALE_MS - 60_000) });
    t.seoScan.push({ id: "s4", clientAccountId: "cA", kind: "REGENERATE", status: "RUNNING", startedAt: new Date() });
    expect((await runPortalSeoScanNow("cA")).ok).toBe(true);
    expect(startSeoScan).toHaveBeenCalledTimes(1);
  });

  it("a refused start shows agency users plain text, the team the raw text", async () => {
    features(A, GO);
    startSeoScan.mockResolvedValue({ ok: false, message: `Sidecar refused: ${GREY} invalid_grant` });
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: "Something went wrong. Ask your account manager." });
    asTeam("ADMIN");
    expect(await runPortalSeoScanNow("cA")).toEqual({ ok: false, message: `Sidecar refused: ${GREY} invalid_grant` });
  });

  it("agency B's run:seo-fixes doesn't let B scan A's client", async () => {
    asAgency(B);
    expect(await runPortalSeoScanNow("cA")).toEqual(NOT_FOUND);
    none();
    expect(loadGscScope).not.toHaveBeenCalled();
  });
});

describe("page", () => {
  it("is off without tool:seo-fixes", async () => {
    features(A, ["automation:seo-autopilot"]);
    expect(await getPortalSeoFixesPage()).toEqual({ featureOn: false });
  });

  it("To review: open fixes of ACTIVE clients only, biggest gain first", async () => {
    t.seoFix.push(fix({ id: "fA3", clientAccountId: "cA2", expectedGain: 50, pageUrl: "https://a2.example/", pageUrlRaw: "https://a2.example/" }));
    fake = fakeToolDb(t);
    const page = (await getPortalSeoFixesPage()) as any;
    expect(page.tab).toBe("review");
    expect(page.data.counts).toEqual({ review: 2, clients: 2, history: 2 });
    expect(page.data.review.items.map((r: Row) => [r.id, r.clientName])).toEqual([
      ["fA3", "Alpha Two"],
      ["fA", "Alpha"],
    ]);
  });

  it("with nothing to review it opens Clients", async () => {
    theFix("fA").status = "DONE";
    const page = (await getPortalSeoFixesPage()) as any;
    expect(page.tab).toBe("clients");
  });

  it("Clients: setup without Search Console (Fix → Setup tab), problem when the last scan failed, cap as mode, next from the catalog", async () => {
    const page = (await getPortalSeoFixesPage("clients")) as any;
    expect(page.data.clients.items).toEqual([
      expect.objectContaining({
        clientAccountId: "cA",
        status: "problem",
        problem: "The last scan failed",
        fixHref: null,
        last: "2026-12-08T18:00:00.000Z",
        next: NEXT_RUN.toISOString(),
        mode: "Up to 7 fixes a week",
        enabled: true,
      }),
      expect.objectContaining({
        clientAccountId: "cA2",
        status: "setup",
        fixHref: "/portal/clients/cA2?tab=setup",
        last: null,
        mode: "Up to 5 fixes a week",
        enabled: true,
      }),
    ]);
  });

  it("a switched-off client is off with no next run, even with a failed scan or no Search Console (M3)", async () => {
    t.seoFixConfig[0].enabled = false;
    t.seoFixConfig.push({ id: "cfgA2", clientAccountId: "cA2", enabled: false, cap: 5, lastScanAt: null, unreadablePages: 0 });
    fake = fakeToolDb(t);
    const page = (await getPortalSeoFixesPage("clients")) as any;
    expect(page.data.clients.items.map((r: Row) => [r.clientAccountId, r.status, r.problem, r.fixHref, r.next, r.enabled])).toEqual([
      ["cA", "off", null, null, null, false],
      ["cA2", "off", null, null, null, false],
    ]);
    const counts = await seoFixesCounts([A]);
    expect(counts).toEqual([{ agencyId: A, on: 0, setup: 0, problem: 0, review: 1 }]);
  });

  it("History: done and skipped, newest first", async () => {
    const page = (await getPortalSeoFixesPage("history")) as any;
    expect(page.data.history.items.map((r: Row) => [r.id, r.status, r.liveCheck])).toEqual([
      ["fAd", "DONE", "LIVE"],
      ["fAs", "SKIPPED", null],
    ]);
  });

  it("flags: canRunNow follows portalMayRunNow, a team MEMBER reads only, a team ADMIN is host team", async () => {
    let page = (await getPortalSeoFixesPage()) as any;
    expect(page).toMatchObject({ canWrite: true, canRunNow: false, host: "portal" });
    features(A, [...ON, "run:seo-fixes"]);
    page = (await getPortalSeoFixesPage()) as any;
    expect(page.canRunNow).toBe(true);
    asTeam("MEMBER");
    page = (await getPortalSeoFixesPage()) as any;
    expect(page).toMatchObject({ canWrite: false, canRunNow: false, host: "portal" });
    asTeam("ADMIN");
    page = (await getPortalSeoFixesPage()) as any;
    expect(page).toMatchObject({ canWrite: true, canRunNow: true, host: "team" });
  });

  it("reads are batched: one config, one scan and one data-source query for the Clients tab", async () => {
    await getPortalSeoFixesPage("clients");
    const d = fake.scoped(A) as any;
    expect(d.seoFixConfig.findMany).toHaveBeenCalledTimes(1);
    expect(d.seoScan.findMany).toHaveBeenCalledTimes(1);
    expect(d.clientDataSource.findMany).toHaveBeenCalledTimes(1);
  });
});

describe("no raw text or grey address for agency users", () => {
  it("page payloads", async () => {
    for (const tab of ["review", "clients", "history"]) {
      expect(JSON.stringify(await getPortalSeoFixesPage(tab))).not.toContain(GREY);
    }
  });

  it("the fix panel drops the team's regenerate notes; the team sees them", async () => {
    const view = await getPortalSeoFix("fA");
    expect(view).toMatchObject({ id: "fA", clientName: "Alpha", status: "OPEN" });
    expect(JSON.stringify(view)).not.toContain(GREY);
    expect(view!.history).toEqual([{ draft: {}, replacedAt: "2026-12-02", note: null }]);
    asTeam("ADMIN");
    expect(JSON.stringify(await getPortalSeoFix("fA"))).toContain(GREY);
  });

  it("the team viewer sees the raw scan message on the problem", async () => {
    asTeam("ADMIN");
    const page = (await getPortalSeoFixesPage("clients")) as any;
    expect(page.data.clients.items[0].problem).toBe(`The last scan failed: Sidecar refused: Gmail ${GREY} invalid_grant`);
  });
});
/* eslint-enable @typescript-eslint/no-explicit-any */
