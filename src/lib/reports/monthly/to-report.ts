// A monthly report's frozen content as a ClientReport, for the client's link (published) and the
// Report tab's preview (draft or published). Pure: the numbers, words and work come only from `content`.
import { periodLabel } from "@/lib/reports/months";
import type { ClientReport } from "@/lib/reports/report-core";
import type { WorkDoneItem } from "@/lib/reports/work-done";
import { applyShown } from "@/lib/reports/questions-shape";
import type { ReportContentV1 } from "./content";

export { periodLabel };

export type PublishedInput = {
  content: ReportContentV1;
  /** A draft has none yet: the note is then signed with today's date. */
  publishedAt: Date | string | null;
  periodStart: string;
  periodEnd: string;
  month?: string;
};

/**
 * `base` gives the client, agency, picker months and published months; the rest comes from the report.
 * Agency notes (ClientReportNote) are never added: the report's own note replaces them.
 */
export function publishedToReport(base: ClientReport, row: PublishedInput): ClientReport {
  const { content } = row;
  const publishedAt = row.publishedAt instanceof Date ? row.publishedAt.toISOString() : (row.publishedAt ?? new Date().toISOString());
  const items: WorkDoneItem[] = content.work
    .filter((w) => !w.hidden)
    .map((w) => ({ day: w.doneOn, kind: w.kind, text: w.title, url: w.url, ref: null }))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return {
    ...base,
    month: row.month ?? base.month,
    headline: content.headline.filter((h) => h.shown).map(({ key, label, value, prev }) => ({ key, label, value, prev })),
    verdict: content.verdict,
    workDone: { items, more: 0 },
    goals: content.goals,
    // Older reports have no questions; an unticked headline item hides its matching lines.
    questions: applyShown(content.questions, new Set(content.headline.filter((h) => !h.shown).map((h) => h.key))),
    // Frozen at publish; a block the agency hid stays hidden. Older reports have none.
    aiVisibility: content.aiVisibility?.shown ? content.aiVisibility : null,
    notes: [],
    empty: false,
    live: null,
    liveFallback: null,
    plan: null,
    comingUpTasks: [],
    published: {
      summary: content.summary,
      improved: content.improved,
      comingUp: content.comingUp,
      note: content.note,
      publishedAt,
      periodLabel: periodLabel(row.periodStart, row.periodEnd),
    },
  };
}
