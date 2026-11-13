import { monthLabel } from "./month";
import { BLOCKS, blockHasData, type Block, type MonthFacts, type Paragraphs } from "./types";

/** Prompt + answer parsing for the monthly highlights draft (one `claude -p` run). */

export function buildHighlightPrompt(input: {
  facts: MonthFacts;
  lines: Record<Block, string[]>;
  goal: string | null;
  strategy: string | null;
  teamNote: string | null;
  errors?: string[];
}): string {
  const { facts, lines } = input;
  const blocks = BLOCKS.map((b) =>
    !blockHasData(facts, b)
      ? `## ${b}\n(no data: return null)`
      : `## ${b}\n${lines[b].map((l) => `- ${l}`).join("\n") || "- (no changes worth noting)"}`
  ).join("\n\n");

  const parts = [
    `You are the SEO account manager at a marketing agency, writing the monthly highlights for ${facts.businessName}, a local service business. The owner reads this. Month: ${monthLabel(facts.month)}, compared with the month before.`,
    input.goal ? `Our goal for this client: ${input.goal}` : null,
    input.strategy ? `Our strategy: ${input.strategy}` : null,
    input.teamNote ? `Note from the team for this draft: ${input.teamNote}` : null,
    `# The month's numbers\n\n${blocks}\n\n# Facts (JSON)\n\n${JSON.stringify(facts)}`,
    `# Write\n\nFor each block, one short paragraph (2 or 3 sentences, at most 60 words) that says what the numbers mean for the business. Be honest about drops and say what they likely mean; no hype. Use only numbers that appear in the facts above (you may round to one decimal). Plain words, US spelling, no em or en dashes, no words like seamless, leverage, navigate, unlock or delve. Don't repeat every number; pick what matters.\n\nAnswer with only this JSON, nothing else:\n{"website": "...", "search": "...", "keywords": "...", "gbp": "..."}\nUse null for a block marked "no data".`,
    input.errors?.length
      ? `# Fix these problems from your last answer\n\n${input.errors.map((e) => `- ${e}`).join("\n")}`
      : null,
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** The first {...} JSON object in the answer; missing / non-string blocks → null. */
export function parseParagraphs(out: string): Paragraphs | null {
  const start = out.indexOf("{");
  const end = out.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(out.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  const res = {} as Paragraphs;
  for (const b of BLOCKS) {
    const v = rec[b];
    res[b] = typeof v === "string" && v.trim() ? v.trim() : null;
  }
  return res;
}
