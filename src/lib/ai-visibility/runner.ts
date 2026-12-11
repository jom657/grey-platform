// Runs AI visibility checks: a locked start (Refresh or the monthly sweep), then the engine calls
// detached from the request, like map grids (src/lib/map-grids/runner.ts).
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { AI_VISIBILITY_FEATURE } from "@/lib/agencies/constants";
import { featureClientWhere } from "@/lib/agencies/features";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { askEngine } from "@/lib/dataforseo/ai-answers";
import { CONCURRENCY } from "./constants";
import { loadCheckInput, type CheckInput } from "./client-input";
import { matchAnswer } from "./match";
import { isDue, isStale, refreshAfter, type RunState } from "./run-state";
import { ENGINES, type AiCell, type AiEngine, type AiVisibilityResults } from "./types";

const MAX_ERROR_LENGTH = 300;
const LOOKBACK_MS = 40 * 86_400_000;

export const START_ERRORS = {
  notConfigured: "AI visibility checks aren't set up on this server",
  notFound: "Client not found",
  inactive: "This client isn't active",
  featureOff: "AI visibility is turned off for this agency",
  noServices: "Add the client's services in the Client Brain first",
  running: "A check is already running",
  notDue: "No check is due this month",
} as const;

type StartResult = { ok: true; runId: string } | { ok: false; error: string };
type Ask = typeof askEngine;

function shortError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return message.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_LENGTH) || "Check failed";
}

const fmtTime = (d: Date) =>
  d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });

/** The RUNNING row for a check, or why not. Concurrent starts for one client are serialised by a row lock on it. */
export async function startAiVisibilityRun(
  clientAccountId: string,
  userId: string | null,
  opts: { scheduled?: boolean; now?: Date } = {},
): Promise<StartResult> {
  if (!isDataForSeoConfigured()) return { ok: false, error: START_ERRORS.notConfigured };
  const now = opts.now ?? new Date();
  const input = await loadCheckInput(clientAccountId);
  if (!input) return { ok: false, error: START_ERRORS.notFound };
  if (input.status !== "ACTIVE") return { ok: false, error: START_ERRORS.inactive };
  if (!input.featureOn) return { ok: false, error: START_ERRORS.featureOff };
  if (!input.questions.length) return { ok: false, error: START_ERRORS.noServices };

  return prisma.$transaction(async (tx): Promise<StartResult> => {
    await tx.$queryRaw`SELECT "id" FROM "ClientAccount" WHERE "id" = ${clientAccountId} FOR UPDATE`;
    const runs: (RunState & { id: string })[] = await tx.aiVisibilityRun.findMany({
      where: { clientAccountId, startedAt: { gt: new Date(now.getTime() - LOOKBACK_MS) } },
      select: { id: true, status: true, trigger: true, startedAt: true },
    });
    const stale = runs.filter((r) => isStale(r, now));
    if (runs.some((r) => r.status === "RUNNING" && !isStale(r, now))) return { ok: false, error: START_ERRORS.running };
    if (stale.length) {
      await tx.aiVisibilityRun.updateMany({
        where: { id: { in: stale.map((r) => r.id) }, status: "RUNNING" },
        data: { status: "FAILED", error: "Check timed out", finishedAt: now },
      });
      for (const r of stale) r.status = "FAILED";
    }
    if (opts.scheduled) {
      if (!isDue(runs, now)) return { ok: false, error: START_ERRORS.notDue };
    } else {
      const after = refreshAfter(runs, now);
      if (after) return { ok: false, error: `You can refresh once a day; next after ${fmtTime(after)}` };
    }
    const run = await tx.aiVisibilityRun.create({
      data: { clientAccountId, trigger: opts.scheduled ? "SCHEDULED" : "MANUAL", status: "RUNNING", startedAt: now, createdById: userId },
      select: { id: true },
    });
    return { ok: true, runId: run.id };
  });
}

/** Run `fns` with at most `limit` in flight. */
async function pool<T>(fns: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(fns.length);
  let next = 0;
  const worker = async () => {
    while (next < fns.length) {
      const i = next++;
      out[i] = await fns[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, fns.length) }, worker));
  return out;
}

type CallResult = { cell: AiCell; cost: number; error: string | null };

async function askOne(ask: Ask, engine: AiEngine, question: string, input: CheckInput): Promise<CallResult> {
  let lastError: unknown = null;
  let cost = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const a = await ask(engine, question);
      cost += a.cost ?? 0;
      const m = matchAnswer(a, input.brand, { question, competitors: input.competitors });
      return { cell: { engine, status: "ok", ...m }, cost, error: null };
    } catch (e) {
      lastError = e;
    }
  }
  return {
    cell: { engine, status: "error", found: false, how: null, snippet: null, named: [], sources: [] },
    cost,
    error: shortError(lastError),
  };
}

async function fail(runId: string, error: string, costUsd: number | null): Promise<void> {
  await prisma.aiVisibilityRun.updateMany({
    where: { id: runId, status: "RUNNING" },
    data: { status: "FAILED", error, finishedAt: new Date(), ...(costUsd === null ? {} : { costUsd }) },
  });
}

/** Ask every question of every engine for a RUNNING row. Never throws: it runs after the response. */
export async function executeAiVisibilityRun(runId: string, deps: { ask?: Ask } = {}): Promise<void> {
  const ask = deps.ask ?? askEngine;
  try {
    const run = await prisma.aiVisibilityRun.findUnique({ where: { id: runId }, select: { status: true, clientAccountId: true } });
    if (!run || run.status !== "RUNNING") return;
    const input = await loadCheckInput(run.clientAccountId);
    if (!input?.featureOn) return fail(runId, START_ERRORS.featureOff, null);
    if (!input.questions.length) return fail(runId, START_ERRORS.noServices, null);

    const jobs = input.questions.flatMap((q) => ENGINES.map((engine) => () => askOne(ask, engine, q.text, input)));
    const done = await pool(jobs, CONCURRENCY);
    const cost = Math.round(done.reduce((s, d) => s + d.cost, 0) * 10_000) / 10_000;
    const answered = done.filter((d) => d.cell.status === "ok");
    if (answered.length * 2 < done.length) {
      const firstError = done.find((d) => d.error)?.error ?? "No answers came back";
      console.error("[ai-visibility] check failed:", firstError);
      return fail(runId, firstError, cost);
    }

    const results: AiVisibilityResults = {
      v: 1,
      brand: input.brand,
      questions: input.questions.map((q, qi) => ({ ...q, cells: done.slice(qi * ENGINES.length, (qi + 1) * ENGINES.length).map((d) => d.cell) })),
      engines: ENGINES.map((engine) => {
        const cells = answered.filter((d) => d.cell.engine === engine);
        return { engine, answers: cells.length, found: cells.filter((d) => d.cell.found).length };
      }),
    };
    const found = answered.filter((d) => d.cell.found).length;
    await prisma.aiVisibilityRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: {
        status: "DONE",
        error: null,
        finishedAt: new Date(),
        answers: answered.length,
        found,
        score: found / answered.length,
        costUsd: cost,
        results: results as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (e) {
    console.error("[ai-visibility] run crashed:", shortError(e));
    try {
      await fail(runId, shortError(e), null);
    } catch (inner) {
      console.error("[ai-visibility] could not mark run failed:", shortError(inner));
    }
  }
}

/** Monthly sweep: every ACTIVE client of an agency with the feature whose check is due, one at a time. */
export async function runDueAiVisibility(now: Date = new Date(), deps: { ask?: Ask } = {}): Promise<{ checked: number; failed: number }> {
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", ...featureClientWhere(AI_VISIBILITY_FEATURE) },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  let checked = 0;
  let failed = 0;
  for (const { id } of clients) {
    // One client's error never stops the sweep.
    try {
      const started = await startAiVisibilityRun(id, null, { scheduled: true, now });
      if (!started.ok) continue;
      checked++;
      await executeAiVisibilityRun(started.runId, deps);
      const after = await prisma.aiVisibilityRun.findUnique({ where: { id: started.runId }, select: { status: true } });
      if (after?.status !== "DONE") failed++;
    } catch (e) {
      failed++;
      console.error("[ai-visibility] sweep: client failed:", shortError(e));
    }
  }
  return { checked, failed };
}
