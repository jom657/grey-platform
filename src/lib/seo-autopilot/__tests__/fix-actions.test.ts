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

import { markSeoFixDoneWith, reopenSeoFixWith, setSeoFixEnabledWith, skipSeoFixWith, type SeoDb } from "../fix-actions";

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
    seoFixConfig: [],
  };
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
    expect(r).toEqual({ ok: true, message: "Skipped. Claude will take the reason into account next time." });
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
