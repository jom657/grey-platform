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
const verifyDoneFix = jest.fn();
jest.mock("@/lib/seo-autopilot/followups", () => ({ verifyDoneFix: (...a: unknown[]) => verifyDoneFix(...a) }));
const reconcileAfterFix = jest.fn();
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix: (...a: unknown[]) => reconcileAfterFix(...a) }));

const loadClient = jest.fn();
jest.mock("@/lib/seo-autopilot/submit", () => ({ ...jest.requireActual("@/lib/seo-autopilot/submit"), loadClient: (...a: unknown[]) => loadClient(...a) }));
const readPage = jest.fn();
jest.mock("@/lib/seo-autopilot/page-reader", () => ({ ...jest.requireActual("@/lib/seo-autopilot/page-reader"), readPage: (...a: unknown[]) => readPage(...a) }));

import { createSeoFixFromDraftWith, markSeoFixDoneWith, reopenSeoFixWith, seoFixDraftErrors, setSeoFixEnabledWith, skipSeoFixWith, type SeoDb } from "../fix-actions";

const A = "agA";
const B = "agB";
let t: Record<string, Row[]>;
const fix = (over: Row = {}): Row => ({
  id: "fA",
  clientAccountId: "cA",
  scanId: "s1",
  type: "TITLE_META",
  status: "OPEN",
  pageUrl: "https://a.example/drains",
  pageUrlRaw: "https://a.example/drains",
  query: "drain cleaning",
  evidence: {},
  current: {},
  draft: {},
  history: [],
  expectedGain: 10,
  skipReason: null,
  skipNote: null,
  liveCheck: null,
  liveCheckTries: 3,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  verifyDoneFix.mockResolvedValue(undefined);
  reconcileAfterFix.mockResolvedValue(undefined);
  t = {
    agency: [
      { id: A, features: ["tool:seo-fixes"] },
      { id: B, features: ["tool:seo-fixes"] },
    ],
    clientAccount: [
      { id: "cA", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE" },
    ],
    seoFix: [fix()],
    seoScan: [],
    seoFixConfig: [],
  };
  loadClient.mockImplementation(async (id: string) => ({
    facts: { businessName: id === "cA" ? "Alpha" : "Bravo", phone: null, address: null, website: id === "cA" ? "https://www.a.example" : "https://b.example", hours: null },
  }));
  readPage.mockResolvedValue({ status: "ok", httpStatus: 200, source: "page", head: { title: "Old title", metaDescription: "Old meta", plugin: "yoast" } });
  fake = fakeToolDb(t);
});

const db = (agencyId: string | null) => (agencyId ? fake.scoped(agencyId) : fake.root) as unknown as SeoDb;
const theFix = () => t.seoFix.find((f) => f.id === "fA")!;

describe("markSeoFixDoneWith", () => {
  it("another agency's db can't see the fix: Not found, nothing changes", async () => {
    expect(await markSeoFixDoneWith(db(B), "fA", "uB")).toEqual({ ok: false, message: "Not found" });
    expect(theFix().status).toBe("OPEN");
    expect(verifyDoneFix).not.toHaveBeenCalled();
  });

  it("marks done through the agency's db, starts the live check, no baseline without a loader", async () => {
    const r = await markSeoFixDoneWith(db(A), "fA", "uA");
    expect(r).toEqual({ ok: true, message: "Marked done. We'll check the page and report the results in about 5 weeks." });
    expect(theFix()).toMatchObject({ status: "DONE", doneById: "uA", liveCheck: "PENDING", liveCheckTries: 0 });
    expect(theFix().baseline).toBeUndefined();
    expect(verifyDoneFix).toHaveBeenCalledWith("fA");
  });

  it("stores the baseline the caller's loader gives (the team path)", async () => {
    const loader = jest.fn(async () => ({ clicks: 12 }));
    await markSeoFixDoneWith(prisma(), "fA", "t1", { baseline: loader });
    expect(loader).toHaveBeenCalledWith(expect.objectContaining({ id: "fA", pageUrl: "https://a.example/drains" }));
    expect(theFix().baseline).toEqual({ clicks: 12 });
  });

  it("a failing baseline loader doesn't stop Mark done", async () => {
    const r = await markSeoFixDoneWith(prisma(), "fA", "t1", { baseline: async () => Promise.reject(new Error("boom")) });
    expect(r.ok).toBe(true);
    expect(theFix().status).toBe("DONE");
  });

  it("Check indexing: no live check", async () => {
    theFix().type = "CHECK_INDEXING";
    await markSeoFixDoneWith(db(A), "fA", "uA");
    expect(theFix().liveCheck).toBeNull();
    expect(verifyDoneFix).not.toHaveBeenCalled();
  });

  it("a fix that isn't open says so; a lost claim is Already handled", async () => {
    theFix().status = "SKIPPED";
    expect(await markSeoFixDoneWith(db(A), "fA", "uA")).toEqual({ ok: false, message: "Only open fixes can be marked done." });
    theFix().status = "OPEN";
    const d = db(A) as any;
    d.seoFix.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await markSeoFixDoneWith(d, "fA", "uA")).toEqual({ ok: false, message: "Already handled" });
    expect(verifyDoneFix).not.toHaveBeenCalled();
  });
});

describe("skipSeoFixWith", () => {
  it("agency B can't skip A's fix", async () => {
    expect(await skipSeoFixWith(db(B), "fA", "WRONG_SERVICE")).toEqual({ ok: false, message: "Not found" });
    expect(theFix().status).toBe("OPEN");
  });

  it("checks the reason and note, then skips", async () => {
    expect(await skipSeoFixWith(db(A), "fA", "NOPE" as never)).toEqual({ ok: false, message: "Pick a reason." });
    expect(await skipSeoFixWith(db(A), "fA", "OTHER", "  ")).toEqual({ ok: false, message: "Add a short note for Other." });
    expect(await skipSeoFixWith(db(A), "fA", "OTHER", "x".repeat(301))).toEqual({ ok: false, message: "Keep the note under 300 characters." });
    expect(theFix().status).toBe("OPEN");
    const r = await skipSeoFixWith(db(A), "fA", "CLIENT_SAID_NO", " not now ");
    expect(r).toEqual({ ok: true, message: "Skipped. The reason is noted for next time." });
    expect(theFix()).toMatchObject({ status: "SKIPPED", skipReason: "CLIENT_SAID_NO", skipNote: "not now" });
  });

  it("a fix that isn't open says so; a lost claim is Already handled", async () => {
    theFix().status = "DONE";
    expect(await skipSeoFixWith(db(A), "fA", "WRONG_SERVICE")).toEqual({ ok: false, message: "Only open fixes can be skipped." });
    theFix().status = "OPEN";
    const d = db(A) as any;
    d.seoFix.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await skipSeoFixWith(d, "fA", "WRONG_SERVICE")).toEqual({ ok: false, message: "Already handled" });
  });
});

describe("reopenSeoFixWith", () => {
  beforeEach(() => {
    Object.assign(theFix(), { status: "SKIPPED", skipReason: "WRONG_SERVICE", skipNote: "n" });
  });

  it("agency B can't reopen A's fix", async () => {
    expect(await reopenSeoFixWith(db(B), "fA")).toEqual({ ok: false, message: "Not found" });
    expect(theFix().status).toBe("SKIPPED");
    expect(reconcileAfterFix).not.toHaveBeenCalled();
  });

  it("reopens and clears the skip; reconciles the not-live problem", async () => {
    expect(await reopenSeoFixWith(db(A), "fA")).toEqual({ ok: true, message: "Reopened." });
    expect(theFix()).toMatchObject({ status: "OPEN", skipReason: null, skipNote: null });
    expect(reconcileAfterFix).toHaveBeenCalledWith(["seofix:fA"]);
  });

  it("only skipped fixes; not when an open twin exists; a lost claim is Already handled", async () => {
    theFix().status = "OPEN";
    expect(await reopenSeoFixWith(db(A), "fA")).toEqual({ ok: false, message: "Only skipped fixes can be reopened." });
    theFix().status = "SKIPPED";
    t.seoFix.push(fix({ id: "fA2" }));
    fake = fakeToolDb(t);
    expect(await reopenSeoFixWith(db(A), "fA")).toEqual({ ok: false, message: "There's already an open fix like this for this page." });
    t.seoFix.pop();
    fake = fakeToolDb(t);
    const d = db(A) as any;
    d.seoFix.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await reopenSeoFixWith(d, "fA")).toEqual({ ok: false, message: "Already handled" });
  });

  it("an open twin created at the same moment (unique index) reads as the twin message", async () => {
    const d = db(A) as any;
    d.seoFix.updateMany.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    expect(await reopenSeoFixWith(d, "fA")).toEqual({ ok: false, message: "There's already an open fix like this for this page." });
  });
});

describe("setSeoFixEnabledWith", () => {
  it("agency B can't switch A's client", async () => {
    expect(await setSeoFixEnabledWith(db(B), "cA", false)).toEqual({ ok: false, message: "Not found" });
    expect(t.seoFixConfig).toEqual([]);
  });

  it("creates or updates the config; the cap is never touched", async () => {
    expect(await setSeoFixEnabledWith(db(A), "cA", false)).toEqual({ ok: true, message: "Saved." });
    expect(t.seoFixConfig).toEqual([expect.objectContaining({ clientAccountId: "cA", enabled: false })]);
    t.seoFixConfig[0].cap = 9;
    expect(await setSeoFixEnabledWith(db(A), "cA", true)).toEqual({ ok: true, message: "Saved." });
    expect(t.seoFixConfig[0]).toMatchObject({ enabled: true, cap: 9 });
  });
});

function prisma() {
  return fake.root as unknown as SeoDb;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

describe("createSeoFixFromDraftWith (agent action)", () => {
  const meta = (over: Row = {}) => ({
    type: "TITLE_META" as const,
    pageUrl: "https://a.example/water-heaters/",
    query: "water heater repair",
    title: "Water Heater Repair in Springfield",
    metaDescription: "Fast water heater repair from licensed plumbers. We fix leaks, no hot water and failed heaters, with upfront pricing. Call us today.",
    altTitle: "Springfield Water Heater Repair Experts",
    altMetaDescription: "Need your water heater repair done right? Our licensed team arrives on time, finds the fault quickly and gives a clear price before work starts.",
    why: "The page title doesn't use the search term.",
    ...over,
  });
  const fixes = () => t.seoFix.filter((f) => f.id !== "fA");

  it("agent fix lands OPEN under an AGENT scan", async () => {
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA");
    expect(r).toEqual({ ok: true, fixId: expect.any(String) });
    expect(t.seoScan).toHaveLength(1);
    expect(t.seoScan[0]).toMatchObject({ kind: "AGENT", status: "DONE", types: ["TITLE_META"], createdById: "uA", message: "Added by an agent" });
    expect(t.seoScan[0].finishedAt).toBeInstanceOf(Date);
    expect(fixes()).toHaveLength(1);
    expect(fixes()[0]).toMatchObject({
      clientAccountId: "cA",
      scanId: t.seoScan[0].id,
      status: "OPEN",
      type: "TITLE_META",
      pageUrl: "https://a.example/water-heaters",
      pageUrlRaw: "https://a.example/water-heaters/",
      query: "water heater repair",
      evidence: { source: "agent" },
      expectedGain: 0,
      plugin: "yoast",
      current: { title: "Old title", metaDescription: "Old meta" },
    });
    expect(fixes()[0].draft).toEqual({
      title: meta().title,
      metaDescription: meta().metaDescription,
      altTitle: meta().altTitle,
      altMetaDescription: meta().altMetaDescription,
      why: meta().why,
    });
  });

  it("a page that can't be read still gets its fix, with an empty current", async () => {
    readPage.mockRejectedValueOnce(new Error("timeout"));
    expect((await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA")).ok).toBe(true);
    expect(fixes()[0]).toMatchObject({ current: {}, plugin: null });
  });

  it("a client website stored without a scheme still matches its pages", async () => {
    loadClient.mockImplementation(async () => ({
      facts: { businessName: "Alpha", phone: null, address: null, website: "www.a.example", hours: null },
    }));
    expect(await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA")).toEqual({ ok: true, fixId: expect.any(String) });
    expect(await seoFixDraftErrors("cA", meta())).toEqual([]);
    // Still off-site for another host, and for a client with no website at all.
    expect(await seoFixDraftErrors("cA", meta({ pageUrl: "https://other.example/x" }))).toEqual(["That page isn't on this client's website."]);
    loadClient.mockImplementation(async () => ({ facts: { businessName: "Alpha", phone: null, address: null, website: null, hours: null } }));
    expect(await seoFixDraftErrors("cA", meta())).toEqual(["That page isn't on this client's website."]);
  });

  it("the agent's draft check turns a client read failure into a plain error", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    loadClient.mockRejectedValueOnce(new Error("connection reset"));
    expect(await seoFixDraftErrors("cA", meta())).toEqual(["This client's details couldn't be read right now. Try again."]);
    err.mockRestore();
  });

  it("off-site page refused", async () => {
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta({ pageUrl: "https://other.example/x" }), "uA");
    expect(r).toEqual({ ok: false, error: "That page isn't on this client's website." });
    expect(t.seoScan).toHaveLength(0);
    expect(readPage).not.toHaveBeenCalled();
  });

  it("dash in the title refused with the rule text", async () => {
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta({ title: "Water Heater Repair \u2014 Springfield" }), "uA");
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Title has an em or en dash") });
    expect(fixes()).toHaveLength(0);
    expect(t.seoScan).toHaveLength(0);
  });

  it("the query's words must show in the copy", async () => {
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta({ query: "boiler installation" }), "uA");
    expect(r).toEqual({ ok: false, error: expect.stringContaining('search term "boiler installation"') });
  });

  it("open twin refused", async () => {
    t.seoFix.push(fix({ id: "twin", pageUrl: "https://a.example/water-heaters" }));
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA");
    expect(r).toEqual({ ok: false, error: "There's already an open fix like this for this page." });
    expect(t.seoScan).toHaveLength(0);
  });

  it("a unique violation at the database is the open twin", async () => {
    const d = db(A);
    (d.seoFix.create as jest.Mock).mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await createSeoFixFromDraftWith(d, "cA", meta(), "uA")).toEqual({ ok: false, error: "There's already an open fix like this for this page." });
  });

  it("foreign client Not found", async () => {
    const r = await createSeoFixFromDraftWith(db(B), "cA", meta(), "uB");
    expect(r).toEqual({ ok: false, error: "Not found" });
    expect(t.seoScan).toHaveLength(0);
    expect(fixes()).toHaveLength(0);
  });

  it("two agencies: each lands its own client's fix; agency B can't add one for A's client", async () => {
    expect((await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA")).ok).toBe(true);
    expect((await createSeoFixFromDraftWith(db(B), "cB", meta({ pageUrl: "https://b.example/heaters" }), "uB")).ok).toBe(true);
    expect(await createSeoFixFromDraftWith(db(B), "cA", meta(), "uB")).toEqual({ ok: false, error: "Not found" });
    expect(fixes().map((f) => f.clientAccountId).sort()).toEqual(["cA", "cB"]);
  });

  it("an agency without SEO Fixes gets the feature text", async () => {
    t.agency[0].features = [];
    const r = await createSeoFixFromDraftWith(db(A), "cA", meta(), "uA");
    expect(r.ok).toBe(false);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("SEO Fixes turned on") });
    expect(t.seoScan).toHaveLength(0);
  });

  it("a schema draft goes through the schema checks", async () => {
    const bad = { type: "SCHEMA" as const, pageUrl: "https://a.example/", jsonLd: { "@context": "https://schema.org", "@type": "Plumber", name: "Alpha", telephone: "555-111-2222" }, notes: "n", missingFacts: [] };
    const r = await createSeoFixFromDraftWith(db(A), "cA", bad, "uA");
    expect(r).toEqual({ ok: false, error: expect.stringContaining("telephone isn't on file") });
    const good = { ...bad, jsonLd: { "@context": "https://schema.org", "@type": "Plumber", name: "Alpha" } };
    expect((await createSeoFixFromDraftWith(db(A), "cA", good, "uA")).ok).toBe(true);
    expect(fixes()[0]).toMatchObject({ type: "SCHEMA", query: null, current: {} });
  });
});
