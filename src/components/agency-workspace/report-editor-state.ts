// Pure state and rules for the Report tab's editor (MonthlyReportEditor): the edit reducer, the payload
// saveReport gets, save and conflict handling, which buttons a report has per status, and chip labels.
import { fmtDay } from "@/components/client-report/format";
import type { ReportContentV1 } from "@/lib/reports/monthly/content";
import type { HeadlineKey } from "@/lib/reports/report-core";

export const CONFLICT_MESSAGE = "This report changed. Reload to see the latest.";
export const NO_CONTACT_EMAIL = "Add the client's email on the Clients page";
export const IMPROVED_LINES = 5;

export type EditorState = { content: ReportContentV1; dirty: boolean };
type TextField = "verdict" | "summary" | "comingUp" | "note";
export type EditorAction =
  | { type: "field"; field: TextField; value: string }
  | { type: "toggleHeadline"; key: HeadlineKey }
  | { type: "toggleAiVisibility" }
  | { type: "setImproved"; index: number; value: string }
  | { type: "addImproved" }
  | { type: "removeImproved"; index: number }
  | { type: "toggleWork"; index: number }
  | { type: "addWork"; line: { title: string; url: string | null; doneOn: string } }
  | { type: "removeWork"; index: number }
  | { type: "reset"; content: ReportContentV1 };

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const c = state.content;
  const edit = (content: ReportContentV1): EditorState => ({ content, dirty: true });
  switch (action.type) {
    case "field":
      return edit({ ...c, [action.field]: action.value });
    case "toggleHeadline":
      return edit({ ...c, headline: c.headline.map((h) => (h.key === action.key ? { ...h, shown: !h.shown } : h)) });
    case "toggleAiVisibility":
      return c.aiVisibility ? edit({ ...c, aiVisibility: { ...c.aiVisibility, shown: !c.aiVisibility.shown } }) : state;
    case "setImproved":
      return edit({ ...c, improved: c.improved.map((l, i) => (i === action.index ? action.value : l)) });
    case "addImproved":
      return c.improved.length >= IMPROVED_LINES ? state : edit({ ...c, improved: [...c.improved, ""] });
    case "removeImproved":
      return edit({ ...c, improved: c.improved.filter((_, i) => i !== action.index) });
    case "toggleWork":
      return edit({ ...c, work: c.work.map((w, i) => (i === action.index ? { ...w, hidden: !w.hidden } : w)) });
    case "addWork":
      return edit({ ...c, work: [...c.work, { kind: "MANUAL", title: action.line.title, url: action.line.url, doneOn: action.line.doneOn, hidden: false }] });
    case "removeWork":
      // Only lines the agency added can be removed; automatic ones are hidden instead.
      return c.work[action.index]?.kind === "MANUAL" ? edit({ ...c, work: c.work.filter((_, i) => i !== action.index) }) : state;
    case "reset":
      return { content: action.content, dirty: false };
  }
}

/** What saveReport gets: the editable fields and the full work list (matched server-side by kind|doneOn|title|url). */
export function editsOf(c: ReportContentV1) {
  return {
    verdict: c.verdict,
    summary: c.summary,
    improved: c.improved,
    headline: c.headline.map((h) => ({ key: h.key, shown: h.shown })),
    work: c.work,
    comingUp: c.comingUp,
    note: c.note,
    ...(c.aiVisibility ? { aiVisibility: { shown: c.aiVisibility.shown } } : {}),
  };
}

export type SaveFn = (clientAccountId: string, id: string, edits: unknown, expectedUpdatedAt: string) => Promise<{ updatedAt: string }>;
export type SaveResult = { ok: true; updatedAt: string } | { ok: false; conflict: boolean; message: string };

/** Saves with the updatedAt the editor loaded; a stale one comes back as a conflict with the reload copy. */
export async function saveReportEdits(
  save: SaveFn,
  args: { clientAccountId: string; id: string; content: ReportContentV1; updatedAt: string },
): Promise<SaveResult> {
  try {
    const r = await save(args.clientAccountId, args.id, editsOf(args.content), args.updatedAt);
    return { ok: true, updatedAt: r.updatedAt };
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : "Couldn't save the report.";
    return message === CONFLICT_MESSAGE ? { ok: false, conflict: true, message: CONFLICT_MESSAGE } : { ok: false, conflict: false, message };
  }
}

export type ReportButtonKey = "refresh" | "redraft" | "publish" | "publishAndEmail" | "unpublish" | "email";
export type ReportButton = { key: ReportButtonKey; label: string; disabled: boolean; reason?: string };

/**
 * A draft: Refresh numbers, Redraft with AI, Publish, Publish and email client. A published report not yet
 * emailed: Unpublish and Email client. A sent one has none (it can't be unpublished). Read-only disables all.
 */
export function reportButtons(input: {
  status: "DRAFT" | "PUBLISHED";
  sent: boolean;
  readOnly: boolean;
  pending: boolean;
  hasContactEmail: boolean;
}): ReportButton[] {
  const off = input.readOnly || input.pending;
  const plain = (key: ReportButtonKey, label: string): ReportButton => ({ key, label, disabled: off });
  const email = (key: ReportButtonKey, label: string): ReportButton => {
    const reason = !input.hasContactEmail ? NO_CONTACT_EMAIL : undefined;
    return { key, label, disabled: off || !!reason, ...(reason ? { reason } : {}) };
  };
  if (input.status === "DRAFT") {
    return [plain("refresh", "Refresh numbers"), plain("redraft", "Redraft with AI"), plain("publish", "Publish"), email("publishAndEmail", "Publish and email client")];
  }
  if (input.sent) return [];
  return [plain("unpublish", "Unpublish"), email("email", "Email client")];
}

/** "Draft", "Published Dec 5", "Sent Dec 5", or nothing. */
export function monthChipLabel(state: "none" | "draft" | "published" | "sent", at: string | null): string {
  if (state === "draft") return "Draft";
  if (state === "published") return at ? `Published ${fmtDay(at)}` : "Published";
  if (state === "sent") return at ? `Sent ${fmtDay(at)}` : "Sent";
  return "";
}
