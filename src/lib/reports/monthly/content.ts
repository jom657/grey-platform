// The frozen content of a monthly client report (ClientMonthlyReport.content), its schema and the
// editable-fields filter. Numbers and goals are never editable: they always come from the stored snapshot.
import { z } from "zod";
import type { WorkKind } from "@prisma/client";
import type { HeadlineKey, ReportGoals } from "@/lib/reports/report-core";

export const VERDICT_MAX = 140;
export const SUMMARY_MAX = 600;
export const IMPROVED_MAX = 160;
export const IMPROVED_LINES = 5;
export const WORK_TITLE_MAX = 200;
export const COMING_UP_MAX = 2000;
export const NOTE_MAX = 2000;
export const URL_MAX = 2000;
const WORK_MAX = 500;

export type ReportContentV1 = {
  v: 1;
  headline: { key: HeadlineKey; label: string; value: number; prev: number | null; shown: boolean }[];
  verdict: string;
  summary: string;
  improved: string[];
  work: { kind: WorkKind | "MANUAL"; title: string; url: string | null; doneOn: string; hidden: boolean }[];
  comingUp: string;
  note: string;
  goals: ReportGoals | null;
};

const httpUrl = z
  .string()
  .max(URL_MAX)
  .refine((u) => {
    try {
      const p = new URL(u);
      return p.protocol === "http:" || p.protocol === "https:";
    } catch {
      return false;
    }
  }, "Links must start with http:// or https://");

const workSchema = z.object({
  kind: z.string().min(1).max(40),
  title: z.string().max(WORK_TITLE_MAX),
  url: httpUrl.nullable(),
  doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hidden: z.boolean(),
});

const contentSchema = z.object({
  v: z.literal(1),
  headline: z
    .array(
      z.object({
        key: z.string(),
        label: z.string().max(80),
        value: z.number(),
        prev: z.number().nullable(),
        shown: z.boolean(),
      }),
    )
    .max(5),
  verdict: z.string().max(VERDICT_MAX),
  summary: z.string().max(SUMMARY_MAX),
  improved: z.array(z.string().max(IMPROVED_MAX)).max(IMPROVED_LINES),
  work: z.array(workSchema).max(WORK_MAX),
  comingUp: z.string().max(COMING_UP_MAX),
  note: z.string().max(NOTE_MAX),
  goals: z.custom<ReportGoals>((g) => g === null || (typeof g === "object" && g !== undefined)).nullable(),
});

export function parseContent(json: unknown): ReportContentV1 {
  return contentSchema.parse(json) as unknown as ReportContentV1;
}

const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Applies the agency's edits to `current`. Only verdict, summary, improved, headline `shown`, work `hidden`,
 * added MANUAL lines, comingUp and note can change; numbers, labels, goals and automatic work lines never do.
 * Text is trimmed and clipped to the limits; a bad link throws.
 */
export function cleanEdits(input: unknown, current: ReportContentV1): ReportContentV1 {
  const e = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: ReportContentV1 = structuredClone(current);

  if ("verdict" in e) out.verdict = clip(e.verdict, VERDICT_MAX);
  if ("summary" in e) out.summary = clip(e.summary, SUMMARY_MAX);
  if ("comingUp" in e) out.comingUp = clip(e.comingUp, COMING_UP_MAX);
  if ("note" in e) out.note = clip(e.note, NOTE_MAX);
  if (Array.isArray(e.improved)) {
    out.improved = e.improved
      .map((l) => clip(l, IMPROVED_MAX))
      .filter(Boolean)
      .slice(0, IMPROVED_LINES);
  }
  if (Array.isArray(e.headline)) {
    for (const h of e.headline as { key?: unknown; shown?: unknown }[]) {
      const target = out.headline.find((x) => x.key === h?.key);
      if (target && typeof h.shown === "boolean") target.shown = h.shown;
    }
  }
  if (Array.isArray(e.work)) {
    const incoming = e.work as Record<string, unknown>[];
    // Automatic lines keep their text and date; only `hidden` is editable, matched by position among automatic lines.
    const incomingAuto = incoming.filter((w) => w?.kind !== "MANUAL");
    const hiddenByIndex = incomingAuto.map((w) => (typeof w?.hidden === "boolean" ? w.hidden : null));
    let i = 0;
    const autoOut = current.work.map((w) => {
      if (w.kind === "MANUAL") return null;
      const h = hiddenByIndex[i++];
      return { ...w, hidden: h === null || h === undefined ? w.hidden : h };
    });
    const manual = incoming
      .filter((w) => w?.kind === "MANUAL")
      .map((w) => {
        const title = clip(w.title, WORK_TITLE_MAX);
        if (!title) throw new Error("A work line needs a title");
        const rawUrl = typeof w.url === "string" ? w.url.trim() : "";
        const url = rawUrl ? httpUrl.parse(rawUrl) : null;
        const doneOn = typeof w.doneOn === "string" ? w.doneOn : "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(doneOn) || new Date(`${doneOn}T00:00:00Z`).toISOString().slice(0, 10) !== doneOn) {
          throw new Error("Date must look like 2026-12-01");
        }
        return { kind: "MANUAL" as const, title, url, doneOn, hidden: w.hidden === true };
      });
    // Keep the original order of automatic lines, then the manual lines.
    out.work = [...(autoOut.filter(Boolean) as ReportContentV1["work"]), ...manual].slice(0, WORK_MAX);
  }
  return out;
}
