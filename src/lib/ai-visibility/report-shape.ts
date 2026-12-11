// The AI visibility block of the client report, as frozen in ReportContentV1.aiVisibility. Pure (no
// database), so client components that import the report content types don't pull Prisma in.
import { z } from "zod";
import { FOUND_FOR_MAX } from "./constants";
import { ENGINES, parseResults, type AiEngine } from "./types";
import type { RunRow } from "./view";

export type ReportAiVisibility = {
  found: number;
  answers: number;
  /** The previous month's check, 0..1. */
  prevScore: number | null;
  engines: { engine: AiEngine; found: number; answers: number }[];
  /** Up to 3 questions the client was named or linked for. */
  foundFor: string[];
  /** YYYY-MM-DD */
  checkedOn: string;
  /** The agency can hide it in a draft. */
  shown: boolean;
};

export const reportAiVisibilitySchema = z.object({
  found: z.number(),
  answers: z.number(),
  prevScore: z.number().nullable(),
  engines: z.array(z.object({ engine: z.enum(ENGINES), found: z.number(), answers: z.number() })).max(ENGINES.length),
  foundFor: z.array(z.string().max(300)).max(FOUND_FOR_MAX),
  checkedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shown: z.boolean(),
});

/** A DONE run as the report's block; null when its results can't be read. Pure. */
export function toReportAiVisibility(run: Pick<RunRow, "startedAt" | "found" | "answers" | "results">, prevScore: number | null): ReportAiVisibility | null {
  const results = parseResults(run.results);
  if (!results || run.answers <= 0) return null;
  return {
    found: run.found,
    answers: run.answers,
    prevScore,
    engines: results.engines.map(({ engine, found, answers }) => ({ engine, found, answers })),
    foundFor: results.questions.filter((q) => q.cells.some((c) => c.found)).slice(0, FOUND_FOR_MAX).map((q) => q.text),
    checkedOn: run.startedAt.toISOString().slice(0, 10),
    shown: true,
  };
}

/** Keeps the agency's `shown` choice from the earlier draft. */
export function keepShown(fresh: ReportAiVisibility | null | undefined, old: ReportAiVisibility | null | undefined): ReportAiVisibility | null {
  if (!fresh) return null;
  return old && old.shown === false ? { ...fresh, shown: false } : fresh;
}

