// A client's goal, strategy and 4-step roadmap, written by the agency and shown on the client's
// report. One row per client. Always through tenantDb(agencyId).
import { tenantDb } from "@/lib/tenant/db";

export const GOAL_MAX = 200;
export const GOAL_TEXT_MAX = 4000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type GoalFields = {
  goal: string | null;
  strategy: string | null;
  roadmap90: string | null;
  roadmap3to6: string | null;
  roadmap7to9: string | null;
  roadmap12: string | null;
  startedOn: string | null; // YYYY-MM-DD
};

const TEXT_FIELDS = [
  ["strategy", "strategy"],
  ["roadmap90", "first 90 days"],
  ["roadmap3to6", "months 3 to 6"],
  ["roadmap7to9", "months 7 to 9"],
  ["roadmap12", "month 12"],
] as const;

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

export function normalizeGoalFields(input: unknown): GoalFields {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const goal = cleanText(src.goal);
  if (goal && goal.length > GOAL_MAX) throw new Error(`The goal can be at most ${GOAL_MAX} characters`);
  const out: GoalFields = { goal, strategy: null, roadmap90: null, roadmap3to6: null, roadmap7to9: null, roadmap12: null, startedOn: null };
  for (const [key, label] of TEXT_FIELDS) {
    const text = cleanText(src[key]);
    if (text && text.length > GOAL_TEXT_MAX) throw new Error(`The ${label} text can be at most 4,000 characters`);
    out[key] = text;
  }
  const started = typeof src.startedOn === "string" ? src.startedOn.trim() : "";
  if (started) {
    const date = DAY_RE.test(started) ? new Date(`${started}T00:00:00.000Z`) : null;
    if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== started) throw new Error("Pick a real start date");
    out.startedOn = started;
  }
  return out;
}

export type RoadmapProgress = { phase: 0 | 1 | 2 | 3; month: number; monthOfPhase: number; fill: number };

const parseDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m: m - 1, d };
};

/** Where the client is on the 4-step roadmap: phases of three months, then the ongoing last step. */
export function roadmapProgress(startedOn: string, today: string): RoadmapProgress {
  const start = parseDay(startedOn);
  const now = parseDay(today);
  if (today < startedOn) return { phase: 0, month: 1, monthOfPhase: 1, fill: 0 };
  const whole = (now.y - start.y) * 12 + (now.m - start.m) - (now.d < start.d ? 1 : 0);
  // Days since the last monthly anniversary (clamped to short months).
  const annivMonth = start.m + whole;
  const lastDay = new Date(Date.UTC(start.y, annivMonth + 1, 0)).getUTCDate();
  const anniv = Date.UTC(start.y, annivMonth, Math.min(start.d, lastDay));
  const days = Math.max(0, Math.floor((Date.UTC(now.y, now.m, now.d) - anniv) / 86_400_000));
  const fractional = whole + Math.min(days / 30, 0.999);
  const phase = (whole >= 9 ? 3 : Math.floor(whole / 3)) as 0 | 1 | 2 | 3;
  if (phase === 3) return { phase, month: whole + 1, monthOfPhase: 3, fill: 1 };
  const fill = Math.min(1, (fractional - 3 * phase) / 3);
  return { phase, month: whole + 1, monthOfPhase: whole - 3 * phase + 1, fill: Math.round(fill * 100) / 100 };
}

const isUniqueClash = (e: unknown) => (e as { code?: string } | null)?.code === "P2002";

export async function getGoals(agencyId: string, clientAccountId: string): Promise<(GoalFields & { updatedAt: string }) | null> {
  const row = await tenantDb(agencyId).clientGoals.findFirst({
    where: { clientAccountId },
    select: { goal: true, strategy: true, roadmap90: true, roadmap3to6: true, roadmap7to9: true, roadmap12: true, startedOn: true, updatedAt: true },
  });
  if (!row) return null;
  return { ...row, startedOn: row.startedOn ? row.startedOn.toISOString().slice(0, 10) : null, updatedAt: row.updatedAt.toISOString() };
}

export async function setGoals(agencyId: string, clientAccountId: string, fields: GoalFields, userId: string | null): Promise<void> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) throw new Error("Forbidden");
  const data = {
    goal: fields.goal,
    strategy: fields.strategy,
    roadmap90: fields.roadmap90,
    roadmap3to6: fields.roadmap3to6,
    roadmap7to9: fields.roadmap7to9,
    roadmap12: fields.roadmap12,
    startedOn: fields.startedOn ? new Date(`${fields.startedOn}T00:00:00.000Z`) : null,
    updatedById: userId,
  };
  const update = () => db.clientGoals.updateMany({ where: { clientAccountId }, data });
  const existing = await db.clientGoals.findFirst({ where: { clientAccountId }, select: { id: true } });
  if (existing) {
    await update();
    return;
  }
  try {
    await db.clientGoals.create({ data: { clientAccountId, ...data } });
  } catch (e) {
    // A second save created the row first (double click): keep these values on it.
    if (!isUniqueClash(e)) throw e;
    await update();
  }
}
