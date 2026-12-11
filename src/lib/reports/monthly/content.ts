// The frozen content of a monthly client report (ClientMonthlyReport.content), its schema and the
// editable-fields filter. Numbers and goals are never editable: they always come from the stored snapshot.
import { z } from "zod";
import type { WorkKind } from "@prisma/client";
import type { HeadlineKey, ReportGoals } from "@/lib/reports/report-core";
import type { ReportQuestions } from "@/lib/reports/questions";
import { keepShown, reportAiVisibilitySchema, type ReportAiVisibility } from "@/lib/ai-visibility/report-shape";

export const VERDICT_MAX = 140;
export const SUMMARY_MAX = 600;
export const IMPROVED_MAX = 160;
export const IMPROVED_LINES = 5;
export const WORK_TITLE_MAX = 200;
export const COMING_UP_MAX = 2000;
export const NOTE_MAX = 2000;
export const URL_MAX = 2000;
const WORK_MAX = 500;
const MANUAL_MAX = 100;
const HEADLINE_MAX = 4;
const HEADLINE_KEYS = ["calls", "leads", "gscClicks", "sessions", "gbpActions"] as const;
const WORK_KINDS = ["BLOG_POST", "SOCIAL_POST", "GBP_POST", "REVIEW_REPLY", "SEO_FIX", "PHOTO", "MANUAL"] as const;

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
  /** The Overview's customers / worth it / found on Google, frozen at the snapshot; absent on older reports. */
  questions?: ReportQuestions | null;
  /** AI visibility (Found on Google), frozen at the snapshot; absent on older reports. */
  aiVisibility?: ReportAiVisibility | null;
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
  kind: z.enum(WORK_KINDS),
  title: z.string().max(WORK_TITLE_MAX),
  url: httpUrl.nullable(),
  doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hidden: z.boolean(),
});

const text = z.string().max(4000).nullable();
const goalsSchema = z.object({
  goal: text,
  strategy: text,
  roadmap: z.object({ d90: text, m3to6: text, m7to9: text, m12: text }),
  progress: z.object({ phase: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), month: z.number(), monthOfPhase: z.number(), fill: z.number() }),
  startedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const CHANNELS = ["lsa", "google-ads", "facebook-ads"] as const;
const NAME_MAX = 40;
const LATEST_MAX = 8;
const fig = z.object({ value: z.number(), prev: z.number().nullable() });
const compared = fig.extend({ lastYear: z.number().nullable() });
const questionsSchema = z.object({
  customers: z
    .object({
      leads: compared.nullable(),
      byChannel: z.array(z.object({ channel: z.enum(CHANNELS), n: z.number() })).max(CHANNELS.length),
      calls: compared.nullable(),
      latest: z.array(z.object({ name: z.string().max(NAME_MAX), at: z.string().max(40) })).max(LATEST_MAX),
    })
    .nullable(),
  value: z.object({ byChannel: z.array(z.object({ channel: z.enum(CHANNELS), costPerLead: z.number(), prev: z.number().nullable() })).max(CHANNELS.length) }).nullable(),
  found: z
    .object({
      pageOne: z.object({ value: z.number(), prev: z.number() }).nullable(),
      rating: z.object({ average: z.number(), total: z.number(), newInPeriod: z.number() }).nullable(),
      traffic: z.object({ searchClicks: fig.nullable(), visits: fig.nullable() }).nullable(),
    })
    .nullable(),
});

const contentSchema = z.object({
  v: z.literal(1),
  headline: z
    .array(
      z.object({
        key: z.enum(HEADLINE_KEYS),
        label: z.string().max(80),
        value: z.number(),
        prev: z.number().nullable(),
        shown: z.boolean(),
      }),
    )
    .max(HEADLINE_MAX),
  verdict: z.string().max(VERDICT_MAX),
  summary: z.string().max(SUMMARY_MAX),
  improved: z.array(z.string().max(IMPROVED_MAX)).max(IMPROVED_LINES),
  work: z.array(workSchema).max(WORK_MAX),
  comingUp: z.string().max(COMING_UP_MAX),
  note: z.string().max(NOTE_MAX),
  goals: goalsSchema.nullable(),
  questions: questionsSchema.nullable().optional(),
  aiVisibility: reportAiVisibilitySchema.nullable().optional(),
});

export function parseContent(json: unknown): ReportContentV1 {
  return contentSchema.parse(json) as unknown as ReportContentV1;
}

export const workKey = (w: { kind: string; doneOn: string; title: string; url: string | null }) => `${w.kind}|${w.doneOn}|${w.title}|${w.url ?? ""}`;

const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Applies the agency's edits to `current`. Only verdict, summary, improved, headline `shown`, work `hidden`,
 * added MANUAL lines, comingUp, note and AI visibility `shown` can change; numbers, labels, goals and automatic work lines never do.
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
  const ai = e.aiVisibility as { shown?: unknown } | null | undefined;
  if (out.aiVisibility && ai && typeof ai === "object" && typeof ai.shown === "boolean") out.aiVisibility.shown = ai.shown;
  if (Array.isArray(e.headline)) {
    for (const h of e.headline as { key?: unknown; shown?: unknown }[]) {
      const target = out.headline.find((x) => x.key === h?.key);
      if (target && typeof h.shown === "boolean") target.shown = h.shown;
    }
  }
  if (Array.isArray(e.work)) {
    // Each incoming automatic line is matched to a stored one by kind|doneOn|title|url; only `hidden` can change.
    // Stored lines with no incoming match keep their flag; incoming automatic lines with no stored match are ignored.
    const incoming = (e.work as Record<string, unknown>[]).filter((w) => w && typeof w === "object");
    const hiddenByKey = new Map<string, boolean>();
    for (const w of incoming) {
      if (w.kind === "MANUAL" || typeof w.hidden !== "boolean") continue;
      hiddenByKey.set(workKey({ kind: String(w.kind), doneOn: String(w.doneOn), title: String(w.title), url: typeof w.url === "string" ? w.url : null }), w.hidden);
    }
    const autoOut = current.work
      .filter((w) => w.kind !== "MANUAL")
      .map((w) => ({ ...w, hidden: hiddenByKey.get(workKey(w)) ?? w.hidden }));
    const manual = incoming
      .filter((w) => w.kind === "MANUAL")
      .slice(0, MANUAL_MAX)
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
    out.work = [...autoOut, ...manual].slice(0, WORK_MAX);
  }
  return out;
}

/**
 * Fresh numbers, work and goals from a new snapshot on top of an existing report: text, headline `shown` flags
 * (by key), work `hidden` flags (by kind|doneOn|title|url), MANUAL lines and the AI visibility `shown` flag are kept.
 */
export function refreshContent(
  old: ReportContentV1,
  snap: {
    headline: ReportContentV1["headline"];
    work: ReportContentV1["work"];
    goals: ReportGoals | null;
    questions?: ReportQuestions | null;
    aiVisibility?: ReportAiVisibility | null;
  },
): ReportContentV1 {
  const shown = new Map(old.headline.map((h) => [h.key, h.shown]));
  const hidden = new Map(old.work.filter((w) => w.kind !== "MANUAL").map((w) => [workKey(w), w.hidden]));
  return {
    ...old,
    headline: snap.headline.map((h) => ({ ...h, shown: shown.get(h.key) ?? true })),
    work: [...snap.work.map((w) => ({ ...w, hidden: hidden.get(workKey(w)) ?? w.hidden })), ...old.work.filter((w) => w.kind === "MANUAL")],
    goals: snap.goals,
    questions: snap.questions ?? null,
    aiVisibility: keepShown(snap.aiVisibility, old.aiVisibility),
  };
}
