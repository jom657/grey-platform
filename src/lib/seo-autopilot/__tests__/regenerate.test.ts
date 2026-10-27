jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    seoFix: { findUnique: jest.fn(), updateMany: jest.fn() },
    seoScan: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  },
}));
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: jest.fn() }));
jest.mock("@/lib/seo-autopilot/limits", () => ({ checkAutopilotRunAllowed: jest.fn() }));
jest.mock("@/lib/clients/brain-context", () => ({ buildClientContext: jest.fn() }));
jest.mock("@/lib/clients/service-list", () => ({ readServiceList: jest.fn(() => []) }));
jest.mock("@/lib/seo-autopilot/submit", () => ({
  ...jest.requireActual("@/lib/seo-autopilot/submit"),
  loadClient: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";
import { loadClient } from "@/lib/seo-autopilot/submit";
import { startRegenerate, runRegenerate, extractJson } from "@/lib/seo-autopilot/regenerate";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;
const meta = (n: number) => ("Water heater repair in Tampa. " + "x".repeat(200)).slice(0, n);
const oldDraft = { title: "Old", metaDescription: meta(130), altTitle: "Old 2", altMetaDescription: meta(130), why: "x" };
const fix = {
  id: "f1",
  clientAccountId: "c1",
  type: "TITLE_META",
  status: "OPEN",
  query: "water heater repair tampa",
  pageUrl: "https://acme.com/a",
  evidence: {},
  current: { title: "Services" },
  draft: oldDraft,
  history: [],
};
const newDraft = {
  title: "Water Heater Repair in Tampa | Acme",
  metaDescription: meta(150),
  altTitle: "Tampa Water Heater Repair | Acme",
  altMetaDescription: meta(140),
  why: "Leads with the term.",
};

beforeEach(() => {
  jest.clearAllMocks();
  db.seoFix.findUnique.mockResolvedValue(fix);
  db.seoFix.updateMany.mockResolvedValue({ count: 1 });
  db.seoScan.findFirst.mockResolvedValue(null);
  db.seoScan.create.mockResolvedValue({ id: "r1" });
  db.seoScan.findUnique.mockResolvedValue({ id: "r1", fixId: "f1", kind: "REGENERATE", candidates: { note: "mention 24/7" } });
  (checkAutopilotRunAllowed as M).mockResolvedValue({ ok: true, used: 0, cap: 40 });
  (loadClient as M).mockResolvedValue({
    client: { businessName: "Acme Plumbing" },
    brain: "ctx",
    facts: { businessName: "Acme Plumbing", phone: null, address: null, website: null, hours: null },
    services: ["Water Heater Repair"],
    cities: ["Tampa"],
  });
});

test("extractJson reads a fenced block or the outermost object", () => {
  expect(extractJson('Here:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  expect(extractJson('noise {"a":{"b":2}} trailing')).toEqual({ a: { b: 2 } });
  expect(extractJson("no json")).toBeNull();
});

test("a valid result replaces the draft and keeps the old one in history", async () => {
  (runSidecarPrompt as M).mockResolvedValue("```json\n" + JSON.stringify(newDraft) + "\n```");
  await runRegenerate("r1");
  const upd = db.seoFix.updateMany.mock.calls[0][0];
  expect(upd.data.draft).toEqual(newDraft);
  expect(upd.data.history[0]).toMatchObject({ draft: oldDraft, note: "mention 24/7" });
  expect(db.seoScan.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "DONE" }) }));
});

test("only an OPEN fix is updated; one marked done meanwhile keeps its draft", async () => {
  (runSidecarPrompt as M).mockResolvedValue(JSON.stringify(newDraft));
  db.seoFix.updateMany.mockResolvedValue({ count: 0 });
  await runRegenerate("r1");
  expect(db.seoFix.updateMany.mock.calls[0][0].where).toEqual({ id: "f1", status: "OPEN" });
  expect(db.seoScan.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", message: "This fix is no longer open" }) })
  );
});

test("refresh regenerates work from the stored page text", async () => {
  db.seoFix.findUnique.mockResolvedValue({ ...fix, type: "REFRESH", current: { contentHash: "h", pageText: "Old drain cleaning page words" } });
  (runSidecarPrompt as M).mockResolvedValue("{}");
  await runRegenerate("r1");
  expect((runSidecarPrompt as M).mock.calls[0][0].prompt).toContain("Old drain cleaning page words");
});

test("an invalid result leaves the draft and fails the run", async () => {
  (runSidecarPrompt as M).mockResolvedValue(JSON.stringify({ ...newDraft, title: "x".repeat(80) }));
  await runRegenerate("r1");
  expect(db.seoFix.updateMany).not.toHaveBeenCalled();
  expect(db.seoScan.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", message: "Couldn't regenerate, try again" }) })
  );
});

test("a sidecar error fails the run", async () => {
  (runSidecarPrompt as M).mockRejectedValue(new Error("down"));
  await runRegenerate("r1");
  expect(db.seoFix.updateMany).not.toHaveBeenCalled();
  expect(db.seoScan.update.mock.calls.at(-1)[0].data.status).toBe("FAILED");
});

test("refused while a regenerate is running for the fix", async () => {
  db.seoScan.findFirst.mockResolvedValue({ id: "running" });
  expect(await startRegenerate("f1", null, "u1")).toEqual({ ok: false, message: "This fix is already being regenerated." });
});

test("check-indexing fixes can't be regenerated", async () => {
  db.seoFix.findUnique.mockResolvedValue({ ...fix, type: "CHECK_INDEXING" });
  expect(await startRegenerate("f1", null, "u1")).toEqual({ ok: false, message: "Nothing to regenerate for this fix." });
});

test("only open fixes", async () => {
  db.seoFix.findUnique.mockResolvedValue({ ...fix, status: "DONE" });
  expect((await startRegenerate("f1", null, "u1")).ok).toBe(false);
});

test("daily cap applies", async () => {
  (checkAutopilotRunAllowed as M).mockResolvedValue({ ok: false, reason: "Daily SEO Autopilot limit reached (40/40), resets at midnight PHT", used: 40, cap: 40 });
  expect(await startRegenerate("f1", null, "u1")).toEqual({ ok: false, message: "Daily SEO Autopilot limit reached (40/40), resets at midnight PHT" });
  expect(db.seoScan.create).not.toHaveBeenCalled();
});
