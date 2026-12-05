/**
 * @jest-environment node
 */
// No jsdom or @testing-library here: the editor's logic is tested through its pure helpers (state reducer,
// buttons per status, save and conflict handling) and the markup with renderToStaticMarkup.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("sonner", () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  usePathname: () => "/portal/clients/c1",
  useSearchParams: () => new URLSearchParams("tab=report"),
}));
jest.mock("@/actions/agency-workspace", () => ({
  draftReport: jest.fn(),
  saveReport: jest.fn(),
  refreshReportNumbers: jest.fn(),
  publishReport: jest.fn(),
  unpublishReport: jest.fn(),
}));

import { MonthlyReportEditor } from "../MonthlyReportEditor";
import {
  CONFLICT_MESSAGE,
  editorReducer,
  editsOf,
  monthChipLabel,
  reportButtons,
  saveReportEdits,
  type EditorState,
} from "../report-editor-state";
import type { ReportContentV1 } from "@/lib/reports/monthly/content";
import type { MonthlyReportRow } from "@/lib/reports/monthly/store";
import type { ReportTabData } from "@/lib/reports/monthly/tab-data";
import type { ClientReport } from "@/lib/reports/report-core";

const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const content: ReportContentV1 = {
  v: 1,
  headline: [
    { key: "calls", label: "Calls", value: 31, prev: 25, shown: true },
    { key: "sessions", label: "Website visits", value: 610, prev: null, shown: true },
  ],
  verdict: "More calls in November.",
  summary: "A good month.",
  improved: ["Calls went up"],
  work: [
    { kind: "BLOG_POST", title: "A post", url: "https://example.com/a", doneOn: "2026-11-03", hidden: false },
    { kind: "MANUAL", title: "Added a citation", url: null, doneOn: "2026-11-20", hidden: false },
  ],
  comingUp: "Two more pages.",
  note: "",
  goals: null,
};

const row = (over: Partial<MonthlyReportRow> = {}): MonthlyReportRow => ({
  id: "r1",
  clientAccountId: "c1",
  month: "2026-11",
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  status: "DRAFT",
  content,
  aiDraftedAt: null,
  aiError: null,
  publishedAt: null,
  publishedById: null,
  sentAt: null,
  sentTo: [],
  sendError: null,
  updatedById: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: [],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
  liveFallback: null,
  published: null,
  publishedMonths: [],
};

const data = (r: MonthlyReportRow | null): ReportTabData => ({
  month: "2026-11",
  months: [
    { month: "2026-11", state: r ? (r.status === "DRAFT" ? "draft" : r.sentAt ? "sent" : "published") : "none", at: r?.sentAt ?? r?.publishedAt ?? null },
    { month: "2026-10", state: "published", at: "2026-11-05T12:00:00.000Z" },
  ],
  row: r,
  preview: r ? base : null,
  defaultPeriod: { start: "2026-11-01", end: "2026-11-30" },
});

const render = (props: Partial<React.ComponentProps<typeof MonthlyReportEditor>> = {}) =>
  renderToStaticMarkup(
    React.createElement(MonthlyReportEditor, { scope: "portal", clientAccountId: "c1", data: data(row()), readOnly: false, hasContactEmail: true, ...props }),
  );

/** Every <button ...> tag with its text, so a test can check disabled per label. */
function buttons(html: string): { label: string; disabled: boolean }[] {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ label: text(m[2]).trim(), disabled: /\sdisabled(=|\s|$)/.test(m[1]) }));
}

describe("editor save", () => {
  it("editor save sends expectedUpdatedAt and shows the reload copy on conflict", async () => {
    const save = jest.fn().mockResolvedValue({ updatedAt: "2026-12-01T11:00:00.000Z" });
    const ok = await saveReportEdits(save, { clientAccountId: "c1", id: "r1", content, updatedAt: "2026-12-01T10:00:00.000Z" });
    expect(save).toHaveBeenCalledWith("c1", "r1", editsOf(content), "2026-12-01T10:00:00.000Z");
    expect(ok).toEqual({ ok: true, updatedAt: "2026-12-01T11:00:00.000Z" });

    save.mockRejectedValueOnce(new Error("This report changed. Reload to see the latest."));
    const conflict = await saveReportEdits(save, { clientAccountId: "c1", id: "r1", content, updatedAt: "2026-12-01T10:00:00.000Z" });
    expect(conflict).toEqual({ ok: false, conflict: true, message: CONFLICT_MESSAGE });
    expect(CONFLICT_MESSAGE).toBe("This report changed. Reload to see the latest.");

    save.mockRejectedValueOnce(new Error("Links must start with http:// or https://"));
    expect(await saveReportEdits(save, { clientAccountId: "c1", id: "r1", content, updatedAt: "x" })).toEqual({
      ok: false,
      conflict: false,
      message: "Links must start with http:// or https://",
    });
  });

  it("edits carry the full work list and headline flags", () => {
    const e = editsOf(content);
    expect(e.work).toEqual(content.work);
    expect(e.headline).toEqual([
      { key: "calls", shown: true },
      { key: "sessions", shown: true },
    ]);
    expect(Object.keys(e).sort()).toEqual(["comingUp", "headline", "improved", "note", "summary", "verdict", "work"]);
  });
});

describe("editorReducer", () => {
  const start: EditorState = { content, dirty: false };
  it("edits mark the state dirty; reset clears it", () => {
    const s1 = editorReducer(start, { type: "field", field: "verdict", value: "Busy month." });
    expect(s1).toMatchObject({ dirty: true, content: { verdict: "Busy month." } });
    expect(start.content.verdict).toBe("More calls in November.");
    const s2 = editorReducer(s1, { type: "toggleHeadline", key: "calls" });
    expect(s2.content.headline[0].shown).toBe(false);
    const s3 = editorReducer(s2, { type: "toggleWork", index: 0 });
    expect(s3.content.work[0].hidden).toBe(true);
    const s4 = editorReducer(s3, { type: "addWork", line: { title: "Fixed the map pin", url: null, doneOn: "2026-11-25" } });
    expect(s4.content.work.at(-1)).toEqual({ kind: "MANUAL", title: "Fixed the map pin", url: null, doneOn: "2026-11-25", hidden: false });
    const s5 = editorReducer(s4, { type: "removeWork", index: 1 });
    expect(s5.content.work.map((w) => w.title)).toEqual(["A post", "Fixed the map pin"]);
    expect(editorReducer(s5, { type: "reset", content })).toEqual({ content, dirty: false });
  });

  it("improved lines: add up to 5, edit, remove", () => {
    let s = start;
    for (let i = 0; i < 6; i++) s = editorReducer(s, { type: "addImproved" });
    expect(s.content.improved).toHaveLength(5);
    s = editorReducer(s, { type: "setImproved", index: 1, value: "Visits went up" });
    expect(s.content.improved[1]).toBe("Visits went up");
    s = editorReducer(s, { type: "removeImproved", index: 0 });
    expect(s.content.improved[0]).toBe("Visits went up");
  });

  it("removeWork never removes an automatic line", () => {
    expect(editorReducer(start, { type: "removeWork", index: 0 }).content.work).toHaveLength(2);
  });
});

describe("reportButtons", () => {
  const ctx = { readOnly: false, pending: false, hasContactEmail: true, emailReady: true };
  const keys = (b: ReturnType<typeof reportButtons>) => b.map((x) => x.label);
  it("per status", () => {
    expect(keys(reportButtons({ ...ctx, status: "DRAFT", sent: false }))).toEqual(["Refresh numbers", "Redraft with AI", "Publish", "Publish and email client"]);
    expect(keys(reportButtons({ ...ctx, status: "PUBLISHED", sent: false }))).toEqual(["Unpublish", "Email client"]);
    expect(keys(reportButtons({ ...ctx, status: "PUBLISHED", sent: true }))).toEqual([]);
    expect(reportButtons({ ...ctx, status: "DRAFT", sent: false }).every((b) => !b.disabled)).toBe(true);
  });
  it("email waits for the next step, then for the client's email", () => {
    const notReady = reportButtons({ ...ctx, emailReady: false, status: "DRAFT", sent: false }).find((b) => b.key === "publishAndEmail");
    expect(notReady).toMatchObject({ disabled: true, reason: "Email comes in the next step" });
    const noEmail = reportButtons({ ...ctx, hasContactEmail: false, status: "PUBLISHED", sent: false }).find((b) => b.key === "email");
    expect(noEmail).toMatchObject({ disabled: true, reason: "Add the client's email on the Clients page" });
  });
  it("read-only disables everything", () => {
    for (const status of ["DRAFT", "PUBLISHED"] as const) {
      expect(reportButtons({ ...ctx, readOnly: true, status, sent: false }).every((b) => b.disabled)).toBe(true);
    }
  });
});

it("month chip labels", () => {
  expect(monthChipLabel("none", null)).toBe("");
  expect(monthChipLabel("draft", null)).toBe("Draft");
  expect(monthChipLabel("published", "2026-12-05T12:00:00.000Z")).toBe("Published Dec 5");
  expect(monthChipLabel("sent", "2026-12-05T12:00:00.000Z")).toBe("Sent Dec 5");
});

describe("MonthlyReportEditor markup", () => {
  it("no row: Draft report with the period inputs", () => {
    const h = render({ data: data(null) });
    expect(text(h)).toContain("Draft report");
    expect(h).toContain('value="2026-11-01"');
    expect(h).toContain('value="2026-11-30"');
    expect(h).toContain('min="2026-10-01"');
  });

  it("a draft shows the editor, the preview and the actions", () => {
    const h = render();
    const t = text(h);
    for (const s of ["Save", "Refresh numbers", "Redraft with AI", "Publish", "Publish and email client", "Preview", "More calls in November."]) expect(t).toContain(s);
    expect(t).toContain("Published Nov 5");
    expect(h).toContain("client-report");
    expect(h).toContain("--report-accent:#0f6e6a");
    expect(h).toContain('href="/portal/clients/c1?tab=report&amp;reportMonth=2026-10"');
  });

  it("aiError shows the template line", () => {
    expect(text(render({ data: data(row({ aiError: "sidecar unavailable" })) }))).toContain("Written from a template; the AI draft wasn't available");
    expect(text(render())).not.toContain("Written from a template");
  });

  it("read-only editor disables every action", () => {
    for (const r of [row(), row({ status: "PUBLISHED", publishedAt: "2026-12-05T12:00:00.000Z" })]) {
      const b = buttons(render({ data: data(r), readOnly: true })).filter((x) => x.label !== "Edit" && x.label !== "Preview");
      expect(b.length).toBeGreaterThan(0);
      expect(b.filter((x) => !x.disabled)).toEqual([]);
    }
    expect(buttons(render({ data: data(null), readOnly: true })).every((x) => x.disabled)).toBe(true);
  });

  it("email button disabled with the contact-email copy when hasContactEmail is false", () => {
    const fn = jest.fn();
    const h = render({ hasContactEmail: false, emailActions: { publishAndEmail: fn, email: fn } });
    expect(buttons(h).find((b) => b.label === "Publish and email client")?.disabled).toBe(true);
    expect(text(h)).toContain("Add the client's email on the Clients page");
    const pub = render({ data: data(row({ status: "PUBLISHED", publishedAt: "2026-12-05T12:00:00.000Z" })), hasContactEmail: false, emailActions: { publishAndEmail: fn, email: fn } });
    expect(buttons(pub).find((b) => b.label === "Email client")?.disabled).toBe(true);
    expect(text(pub)).toContain("Add the client's email on the Clients page");
  });

  it("without emailActions the email buttons say it comes in the next step", () => {
    const h = render();
    expect(buttons(h).find((b) => b.label === "Publish and email client")?.disabled).toBe(true);
    expect(h).toContain("Email comes in the next step");
  });
});
