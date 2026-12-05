// AI draft of a monthly client report, through the Claude Code sidecar. Any AI failure (sidecar down,
// unreadable answer, a URL or brand word in the text) falls back to template text and sets aiError:
// a draft is always created. The AI never writes the note.
import { z } from "zod";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { buildVerdict } from "@/lib/reports/verdict";
import { validateMonth } from "@/lib/reports/notes";
import { buildSnapshot, validPeriod } from "./snapshot";
import { createDraft, getMonthlyReport, setDraftAi } from "./store";
import { COMING_UP_MAX, IMPROVED_LINES, IMPROVED_MAX, SUMMARY_MAX, VERDICT_MAX, type ReportContentV1 } from "./content";

type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;
type Period = { start: string; end: string };
export type AiText = { verdict: string; summary: string; improved: string[]; comingUp: string };

const MAX_WORK_TITLES = 30;
const URL_RE = /https?:\/\//i;
const BLOCKED = ["magnet", "magnetos", "reporting ceo", "agency seo", "team.marketing", "claude", "anthropic", "openai", "chatgpt", "semrush", "dataforseo"];
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (t: string) => new RegExp(`\\b${escapeRe(t)}\\b`, "i");
/** Whole-word blocked terms, minus any that are part of the client's own business name. */
function blockedRe(clientName: string): RegExp | null {
  const terms = BLOCKED.filter((t) => !wordRe(t).test(clientName));
  return terms.length ? new RegExp(`\\b(?:${terms.map(escapeRe).join("|")})\\b`, "i") : null;
}

export const AI_UNAVAILABLE = "The AI draft wasn't available";
export const AI_UNREADABLE = "The AI draft couldn't be read";
export const AI_BAD_WORDS = "The AI draft used words we can't send";

export function buildPrompt(s: Snapshot, period: Period): string {
  const lines: string[] = [];
  lines.push(
    `You write the short written summary at the top of a monthly marketing report that we, the agency, send to our client, the owner of ${s.clientName}.`,
    "",
    "Rules:",
    "- Plain words to the business owner. Speak to them as \"you\"; speak for the agency as \"we\".",
    "- No platform, tool, software or vendor names. No URLs. No jargon.",
    "- Only use the facts below. Never invent numbers.",
    "- Verdict: one sentence, at most 140 characters. Summary: 2 to 4 sentences, at most 600 characters.",
    "- improved: up to 5 short lines (each at most 160 characters) about what got better. Use an empty list if nothing did.",
    "- comingUp: what we plan next, in plain words, at most 2000 characters. Base it on the plan below; empty string if there is no plan.",
    "",
    `Business: ${s.clientName}`,
    `Report period: ${period.start} to ${period.end}`,
  );
  if (s.goals?.goal) lines.push(`Their goal: ${s.goals.goal}`);
  if (s.goals?.strategy) lines.push(`Our strategy: ${s.goals.strategy}`);
  lines.push("", "Headline numbers (this period, and the period before when known):");
  if (s.headline.length === 0) lines.push("- none available");
  for (const h of s.headline) lines.push(`- ${h.label}: ${h.value}${h.prev !== null ? ` (before: ${h.prev})` : ""}`);
  lines.push("", "What improved (candidates):");
  if (s.improvedCandidates.length === 0) lines.push("- none");
  for (const c of s.improvedCandidates) lines.push(`- ${c}`);
  lines.push("", "Work we did:");
  const titles = s.work.filter((w) => !w.hidden).slice(0, MAX_WORK_TITLES);
  if (titles.length === 0) lines.push("- none recorded");
  for (const w of titles) lines.push(`- ${w.title}`);
  lines.push("", "Our plan for what's next:", s.comingUp.trim() || "(no plan written)");
  lines.push("", 'Answer with only JSON, no other text: {"verdict": string, "summary": string, "improved": string[], "comingUp": string}');
  return lines.join("\n");
}

const aiSchema = z.object({
  verdict: z.string(),
  summary: z.string(),
  improved: z.array(z.string()),
  comingUp: z.string(),
});

export function parseAiText(raw: string, clientName = ""): AiText | { error: string } {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return { error: AI_UNREADABLE };
  const block = raw.slice(start, end + 1);
  let json: unknown;
  try {
    json = JSON.parse(block);
  } catch {
    return { error: AI_UNREADABLE };
  }
  const p = aiSchema.safeParse(json);
  if (!p.success) return { error: AI_UNREADABLE };
  const all = [p.data.verdict, p.data.summary, p.data.comingUp, ...p.data.improved].join("\n");
  if (URL_RE.test(all)) return { error: AI_BAD_WORDS };
  if (blockedRe(clientName)?.test(all)) return { error: AI_BAD_WORDS };
  const verdict = p.data.verdict.trim().slice(0, VERDICT_MAX);
  if (!verdict) return { error: AI_UNREADABLE };
  return {
    verdict,
    summary: p.data.summary.trim().slice(0, SUMMARY_MAX),
    improved: p.data.improved.map((l) => l.trim().slice(0, IMPROVED_MAX)).filter(Boolean).slice(0, IMPROVED_LINES),
    comingUp: p.data.comingUp.trim().slice(0, COMING_UP_MAX),
  };
}

export function templateText(s: Snapshot, month: string): AiText {
  return {
    verdict: buildVerdict({ live: false, month, headline: s.headline }).slice(0, VERDICT_MAX),
    summary: "",
    improved: s.improvedCandidates.slice(0, IMPROVED_LINES).map((l) => l.slice(0, IMPROVED_MAX)),
    comingUp: s.comingUp.slice(0, COMING_UP_MAX),
  };
}

const workKey = (w: { kind: string; doneOn: string; title: string; url: string | null }) => `${w.kind}|${w.doneOn}|${w.title}|${w.url ?? ""}`;

function wholeMonth(month: string): Period {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

export async function draftMonthlyReport(
  agencyId: string,
  clientAccountId: string,
  month: string,
  opts: { period?: Period; userId?: string | null; now?: Date } = {},
): Promise<{ id: string; aiError: string | null }> {
  validateMonth(month);
  const existing = await getMonthlyReport(agencyId, clientAccountId, month);
  if (existing?.status === "PUBLISHED") throw new Error("Unpublish first");
  const period = opts.period ?? (existing ? { start: existing.periodStart, end: existing.periodEnd } : wholeMonth(month));
  if (opts.period) validPeriod(opts.period.start, opts.period.end, month, opts.now ?? new Date());
  const userId = opts.userId ?? null;
  const snap = await buildSnapshot(agencyId, clientAccountId, period, opts.now);

  let text: AiText;
  let aiError: string | null = null;
  try {
    const out = await runSidecarPrompt({
      runId: `monthly-report:${clientAccountId}:${month}:${Date.now()}`,
      skillName: "monthly-report",
      prompt: buildPrompt(snap, period),
    });
    const parsed = parseAiText(out, snap.clientName);
    if ("error" in parsed) {
      console.error("[monthly-report] AI draft rejected:", parsed.error);
      aiError = parsed.error;
      text = templateText(snap, month);
    } else {
      text = parsed;
    }
  } catch (e) {
    console.error("[monthly-report] AI draft failed:", e instanceof Error ? e.message : "unknown error");
    aiError = AI_UNAVAILABLE;
    text = templateText(snap, month);
  }

  const meta = { aiDraftedAt: aiError ? null : (opts.now ?? new Date()), aiError, userId };
  if (!existing) {
    const content: ReportContentV1 = {
      v: 1,
      headline: snap.headline.map((h) => ({ ...h, shown: true })),
      verdict: text.verdict,
      summary: text.summary,
      improved: text.improved,
      work: snap.work,
      comingUp: text.comingUp,
      note: snap.notesSeed,
      goals: snap.goals,
    };
    const row = await createDraft(agencyId, clientAccountId, month, period, content, meta);
    return { id: row.id, aiError };
  }

  // Redraft: new AI text and fresh numbers; keep hidden flags, shown flags, added MANUAL lines and the note.
  const old = existing.content;
  const hidden = new Map(old.work.filter((w) => w.kind !== "MANUAL").map((w) => [workKey(w), w.hidden]));
  const shown = new Map(old.headline.map((h) => [h.key, h.shown]));
  // A failed AI on a redraft keeps the text already there; only the numbers, work and goals refresh.
  const keep = aiError !== null;
  const content: ReportContentV1 = {
    v: 1,
    headline: snap.headline.map((h) => ({ ...h, shown: shown.get(h.key) ?? true })),
    verdict: keep ? old.verdict : text.verdict,
    summary: keep ? old.summary : text.summary,
    improved: keep ? old.improved : text.improved,
    work: [...snap.work.map((w) => ({ ...w, hidden: hidden.get(workKey(w)) ?? w.hidden })), ...old.work.filter((w) => w.kind === "MANUAL")],
    comingUp: keep ? old.comingUp : text.comingUp,
    note: old.note,
    goals: snap.goals,
  };
  await setDraftAi(agencyId, existing.id, content, meta, period);
  return { id: existing.id, aiError };
}

