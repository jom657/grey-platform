import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { getMagnetClient } from "@/lib/magnet/queries";
import { buildMonthFacts } from "./facts";
import { factsToLines } from "./lines";
import { buildHighlightPrompt, parseParagraphs } from "./prompt";
import { BLOCKS, type MonthFacts } from "./types";
import { validateParagraphs } from "./validate";

/**
 * Draft lifecycle for one client-month: request (claim the row) and run
 * (facts → sidecar → check → READY / FAILED). Nothing here is client-visible
 * until the team approves.
 */

export const HIGHLIGHT_SKILL = "monthly-highlights";
const STALE_MS = 10 * 60 * 1000;
const TRIES = 2;

/**
 * Claims the (client, month) row for drafting. A row already DRAFTING (and not
 * stale) is left alone; an APPROVED month must be unapproved first. Unless
 * `inline`, the run starts in the background; `inline` callers (the monthly
 * cron) await `runHighlightDraft` themselves.
 */
export async function requestHighlightDraft(
  magnetClientId: number,
  month: string,
  opts: { note?: string | null; inline?: boolean }
): Promise<{ id: string; started: boolean }> {
  const teamNote = opts.note?.trim() || null;
  const existing = await prisma.monthlyHighlight.findUnique({
    where: { magnetClientId_month: { magnetClientId, month } },
    select: { id: true, status: true, updatedAt: true },
  });
  if (existing?.status === "APPROVED") {
    throw new Error("Unapprove this month before drafting again");
  }

  let id: string;
  if (existing) {
    const claimed = await prisma.monthlyHighlight.updateMany({
      where: {
        id: existing.id,
        OR: [
          { status: { in: ["READY", "FAILED"] } },
          { status: "DRAFTING", updatedAt: { lt: new Date(Date.now() - STALE_MS) } },
        ],
      },
      data: { status: "DRAFTING", error: null, teamNote, edited: Prisma.DbNull, draftedAt: new Date() },
    });
    if (claimed.count === 0) return { id: existing.id, started: false };
    id = existing.id;
  } else {
    try {
      const row = await prisma.monthlyHighlight.create({
        data: { magnetClientId, month, status: "DRAFTING", teamNote, draftedAt: new Date() },
        select: { id: true },
      });
      id = row.id;
    } catch (e) {
      // A concurrent request created it first (unique client+month).
      if ((e as { code?: string }).code === "P2002") {
        const row = await prisma.monthlyHighlight.findUnique({
          where: { magnetClientId_month: { magnetClientId, month } },
          select: { id: true },
        });
        return { id: row!.id, started: false };
      }
      throw e;
    }
  }

  if (!opts.inline) void runHighlightDraft(id).catch(() => {});
  return { id, started: true };
}

/** The claim a run belongs to: `draftedAt` is set fresh on every claim, so a
 *  run that outlived the stale window can't write over a newer draft. */
type Claim = { id: string; draftedAt: Date | null };
const owned = (c: Claim) => ({ id: c.id, status: "DRAFTING" as const, draftedAt: c.draftedAt });

/** FAILED keeps the facts when we have them, so the team can write the text by hand. */
async function fail(c: Claim, error: string, facts?: MonthFacts) {
  await prisma.monthlyHighlight.updateMany({
    where: owned(c),
    data: {
      status: "FAILED",
      error,
      ...(facts ? { facts: facts as unknown as Prisma.InputJsonValue } : {}),
    },
  });
}

async function stillOwned(c: Claim): Promise<boolean> {
  const now = await prisma.monthlyHighlight.findUnique({
    where: { id: c.id },
    select: { status: true, draftedAt: true },
  });
  return now?.status === "DRAFTING" && now.draftedAt?.getTime() === c.draftedAt?.getTime();
}

/** Runs one draft. Only touches the row while it's still DRAFTING under this claim. */
export async function runHighlightDraft(id: string): Promise<void> {
  const row = await prisma.monthlyHighlight.findUnique({
    where: { id },
    select: { id: true, status: true, magnetClientId: true, month: true, teamNote: true, draftedAt: true },
  });
  if (!row || row.status !== "DRAFTING") return;
  const claim: Claim = { id, draftedAt: row.draftedAt };
  let facts: MonthFacts | undefined;

  try {
    const client = await getMagnetClient(row.magnetClientId);
    if (!client) return fail(claim, "The analytics client no longer exists.");
    const [built, brief] = await Promise.all([
      buildMonthFacts(client, row.month),
      prisma.clientReportBrief.findUnique({
        where: { magnetClientId: row.magnetClientId },
        select: { goal: true, strategy: true },
      }),
    ]);
    facts = built;
    if (BLOCKS.every((b) => built[b] == null)) return fail(claim, "No data for this month.");

    const lines = factsToLines(built);
    let errors: string[] = [];
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      if (attempt > 1 && !(await stillOwned(claim))) return;
      const out = await runSidecarPrompt({
        runId: `highlight-${id}-${attempt}`,
        skillName: HIGHLIGHT_SKILL,
        prompt: buildHighlightPrompt({
          facts: built,
          lines,
          goal: brief?.goal ?? null,
          strategy: brief?.strategy ?? null,
          teamNote: row.teamNote,
          errors,
        }),
      });
      const paragraphs = parseParagraphs(out);
      errors = paragraphs ? validateParagraphs(paragraphs, built) : ["Answer with only the JSON object."];
      if (paragraphs && errors.length === 0) {
        await prisma.monthlyHighlight.updateMany({
          where: owned(claim),
          data: {
            status: "READY",
            facts: built as unknown as Prisma.InputJsonValue,
            paragraphs: paragraphs as unknown as Prisma.InputJsonValue,
            error: null,
          },
        });
        return;
      }
    }
    await fail(claim, `Couldn't draft yet, try again, or write the text yourself. (${errors[0]})`, built);
  } catch (e) {
    await fail(claim, `Couldn't draft yet, try again. (${e instanceof Error ? e.message : String(e)})`, facts);
  }
}

/** DRAFTING rows untouched for 10 minutes become FAILED. */
export async function expireStaleDrafts(now: Date = new Date()): Promise<number> {
  const res = await prisma.monthlyHighlight.updateMany({
    where: { status: "DRAFTING", updatedAt: { lt: new Date(now.getTime() - STALE_MS) } },
    data: { status: "FAILED", error: "Drafting timed out, try again." },
  });
  return res.count;
}
