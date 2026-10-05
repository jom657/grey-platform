// Blog & Social house rules: the team lead's own rules for the writer, kept in
// MagnetOS (AutomationRuleVersion, one row per save, newest = current). The
// process itself (tool steps, research, structure) is code-owned in the seeded
// skill; these rules sit on top of it and win over its writing guidance.
// Edited from Automations → Blog & Social → Settings or via the blog_rules_* MCP tools.
import prisma from "@/lib/prisma";
import { BLOG_AUTOMATION_KEY, BLOG_LIMITS } from "@/lib/blog/constants";

export const RULES_MAX_CHARS = 8000;
export type RuleSource = "UI" | "AI" | "MCP" | "RESTORE";
export type RuleVersion = {
  id: string;
  body: string;
  source: RuleSource;
  note: string | null;
  createdByName: string | null;
  createdAt: Date;
};

const KEY = BLOG_AUTOMATION_KEY;
const SELECT = { id: true, body: true, source: true, note: true, createdByName: true, createdAt: true } as const;

/** The current rules, or "" when none were ever saved. */
export async function getHouseRules(): Promise<string> {
  const row = await prisma.automationRuleVersion.findFirst({
    where: { automationKey: KEY },
    orderBy: { createdAt: "desc" },
    select: { body: true },
  });
  return row?.body ?? "";
}

export async function listRuleVersions(limit = 20): Promise<RuleVersion[]> {
  const rows = await prisma.automationRuleVersion.findMany({
    where: { automationKey: KEY },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: SELECT,
  });
  return rows as RuleVersion[];
}

/** Normalizes line endings + trailing space so "unchanged" saves are detected. */
export const normalizeRules = (s: string) =>
  s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

/** Saves a new version. Returns { changed: false } when the text is the same as the current rules. */
export async function saveHouseRules(input: {
  body: string;
  source: RuleSource;
  note?: string | null;
  user?: { id: string | null; name: string | null } | null;
}): Promise<{ changed: boolean; version: RuleVersion | null }> {
  const body = normalizeRules(input.body);
  if (body.length > RULES_MAX_CHARS) throw new Error(`House rules are limited to ${RULES_MAX_CHARS} characters (now ${body.length})`);
  if (body === (await getHouseRules())) return { changed: false, version: null };
  const row = await prisma.automationRuleVersion.create({
    data: {
      automationKey: KEY,
      body,
      source: input.source,
      note: input.note?.trim() || null,
      createdById: input.user?.id ?? null,
      createdByName: input.user?.name ?? null,
    },
    select: SELECT,
  });
  return { changed: true, version: row as RuleVersion };
}

/**
 * Prompt for "Improve with AI": merge the person's idea into the current rules.
 * The process is passed only so the model doesn't repeat or contradict it.
 */
export function buildImprovePrompt(input: { current: string; idea: string; process: string }): string {
  return [
    "You edit the HOUSE RULES for an automated SEO blog writer used by a local-marketing agency.",
    "Do not call any tools. Do not run anything. Reply with the rules text only.",
    "",
    "The writer already follows a fixed PROCESS (below). House rules sit on top of it: they refine topic choice, quality, tone, local detail and SEO choices, and they win over the process's writing guidance.",
    "They can NOT change: the tool steps, the allowed HTML tags, or these checks MagnetOS enforces on every post:",
    `${BLOG_LIMITS.wordsMin}-${BLOG_LIMITS.wordsMax} words; starts with a "Short answer:" paragraph; at least ${BLOG_LIMITS.minH2} H2 sections; an FAQ with at least ${BLOG_LIMITS.minFaq} questions; meta description ${BLOG_LIMITS.metaMin}-${BLOG_LIMITS.metaMax} characters; internal links only to pages that exist; no em/en dashes; no AI buzzwords.`,
    "",
    "Your job: merge the IDEA into the CURRENT RULES.",
    "- Turn the idea into specific, checkable instructions (\"Include a local price range in cost posts, labeled as a typical range\" rather than \"be more helpful\").",
    "- Keep every current rule unless the idea replaces it. Keep the author's wording where it is already clear.",
    "- Remove duplicates and anything the process already says the same way.",
    "- If part of the idea conflicts with the checks above, leave that part out and add one line at the very end starting with \"Note:\" that says what was left out and why.",
    "- Short markdown: optional \"## Heading\" groups and \"- \" bullets. No preamble, no closing remarks, no code fences.",
    `- Under ${Math.floor(RULES_MAX_CHARS / 2)} characters.`,
    "",
    "## CURRENT RULES",
    input.current.trim() || "(none yet)",
    "",
    "## IDEA",
    input.idea.trim(),
    "",
    "## PROCESS (read-only, for reference)",
    input.process.trim(),
  ].join("\n");
}

/** Strips a code fence or preamble the model may add around the rules. */
export function cleanImproved(text: string): string {
  let t = text.trim();
  const fence = t.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
  if (fence) t = fence[1].trim();
  return normalizeRules(t);
}
