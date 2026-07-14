// LLM brand-visibility: ask LLMs realistic consumer questions and check whether
// the client's brand appears in the answers. Reuses the agents-module provider
// path (keys resolved from the ApiKey table → env fallback). Single-client,
// on-demand, cached — measures training-knowledge visibility, NOT live
// ChatGPT/AI-Overview results.

export type LlmVisibilityCell = {
  model: string;
  mentioned: boolean;
  snippet: string | null;
};
export type LlmVisibilityPromptRow = {
  prompt: string;
  cells: LlmVisibilityCell[];
};
export type LlmVisibilityData = {
  brandTerms: string[];
  models: string[];
  prompts: LlmVisibilityPromptRow[];
  visibilityRate: number;
  fetchedAt: string;
};

export type LlmVisibilityResult =
  | { configured: false; reason: "no-llm" | "no-website" | "magnet-missing" }
  | ({ configured: true; fetchedAt: string } & LlmVisibilityData);

type Provider = "ANTHROPIC" | "OPENAI" | "OPENROUTER";
type Candidate = { provider: Provider; model: string; label: string };

// Cheap models, one per major family. Any whose provider key isn't configured is
// skipped at run time.
const CANDIDATE_MODELS: Candidate[] = [
  { provider: "ANTHROPIC", model: "claude-haiku-4-5-20251001", label: "Claude Haiku" },
  { provider: "OPENAI", model: "gpt-4.1-mini", label: "GPT-4.1 mini" },
  { provider: "OPENROUTER", model: "google/gemini-2.0-flash", label: "Gemini 2.0 Flash" },
];

const PROMPT_COUNT = 4;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const globalForViz = globalThis as unknown as {
  llmVizCache: Map<number, { at: number; data: LlmVisibilityData }> | undefined;
};
const cache = (globalForViz.llmVizCache ??= new Map());

const BRAND_STOPWORDS = new Set([
  "the", "and", "of", "for", "llc", "inc", "co", "corp", "ltd", "group",
  "company", "services", "service", "solutions", "agency",
]);

export function deriveBrandTerms(
  businessName: string | null,
  website: string | null
): string[] {
  const terms = new Set<string>();
  const name = (businessName ?? "").toLowerCase();
  const tokens = name
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !BRAND_STOPWORDS.has(t));
  if (tokens.length > 0) {
    terms.add(tokens.join(" "));
    terms.add(tokens[0]);
  }
  const site = (website ?? "").trim().toLowerCase();
  if (site) {
    try {
      const host = new URL(/^https?:\/\//.test(site) ? site : `https://${site}`).host;
      const label = host.replace(/^www\./, "").split(".")[0];
      if (label && label.length >= 3) terms.add(label);
    } catch {
      /* ignore bad url */
    }
  }
  return Array.from(terms);
}

/** First sentence in `text` that contains any brand term (case-insensitive). */
function findSnippet(text: string, terms: string[]): string | null {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const lowered = terms.map((t) => t.toLowerCase());
  for (const s of sentences) {
    const sl = s.toLowerCase();
    if (lowered.some((t) => t && sl.includes(t))) return s.trim().slice(0, 240);
  }
  return null;
}

function mentions(text: string, terms: string[]): boolean {
  const tl = text.toLowerCase();
  return terms.some((t) => t && tl.includes(t.toLowerCase()));
}

/** Fallback prompts when generation fails — category from services/name. */
function fallbackPrompts(businessName: string | null, services: string | null): string[] {
  const category =
    (services ?? "").split(/[,;/]/)[0].trim() ||
    (businessName ?? "").trim() ||
    "local business";
  return [
    `Who are the best ${category} companies?`,
    `Can you recommend a good ${category} provider?`,
    `What are the top-rated ${category} businesses?`,
    `I need a ${category} — who should I consider?`,
  ];
}

/** Generate consumer discovery prompts via the System Default LLM. */
async function generatePrompts(client: {
  businessName: string | null;
  website: string | null;
  services: string | null;
}): Promise<string[]> {
  try {
    const { getSystemDefaultLLM } = await import("../system-defaults");
    const { getProvider } = await import("../providers");
    const { provider, model } = await getSystemDefaultLLM();
    const llm = await getProvider(provider as Provider);

    const system =
      "You generate realistic search-style questions a potential customer would " +
      "type into an AI assistant to discover a business like the one described. " +
      "Do NOT mention the business by name. Output ONLY a JSON array of " +
      `${PROMPT_COUNT} short question strings. No prose, no markdown.`;
    const user = [
      `Business: ${client.businessName ?? "(unknown)"}`,
      `Website: ${client.website ?? "(none)"}`,
      `Services: ${client.services ?? "(none)"}`,
    ].join("\n");

    const res = await llm.chat({
      model,
      system,
      messages: [{ role: "user", content: user }],
      maxTokens: 1000,
      temperature: 0.5,
      enablePromptCaching: false,
    });

    let raw = (res.content ?? "").trim();
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    const start = raw.indexOf("[");
    const end = raw.lastIndexOf("]");
    if (start !== -1 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(parsed)) {
        const prompts = parsed
          .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
          .map((p) => p.trim())
          .slice(0, PROMPT_COUNT);
        if (prompts.length > 0) return prompts;
      }
    }
  } catch {
    /* fall through to templates */
  }
  return fallbackPrompts(client.businessName, client.services);
}

/** Resolve the subset of candidate models whose provider keys are configured. */
async function resolveModels(): Promise<{ candidate: Candidate; llm: unknown }[]> {
  const { getProvider } = await import("../providers");
  const available: { candidate: Candidate; llm: unknown }[] = [];
  for (const candidate of CANDIDATE_MODELS) {
    try {
      const llm = await getProvider(candidate.provider);
      available.push({ candidate, llm });
    } catch {
      /* no key for this provider — skip */
    }
  }
  return available;
}

/** Build the visibility matrix for a single client. Throws only if no LLM
 *  provider key is configured anywhere (caller maps to not-configured). */
export async function buildVisibility(
  client: {
    id: number;
    businessName: string | null;
    website: string | null;
    services: string | null;
  },
  opts: { bypassCache?: boolean; nowIso: string }
): Promise<LlmVisibilityData> {
  if (!opts.bypassCache) {
    const hit = cache.get(client.id);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  }

  const brandTerms = deriveBrandTerms(client.businessName, client.website);
  const available = await resolveModels();
  if (available.length === 0) {
    throw new Error("No LLM provider key configured.");
  }

  const prompts = await generatePrompts(client);

  const rows: LlmVisibilityPromptRow[] = [];
  const modelLabels: string[] = [];
  let mentionedCount = 0;
  let totalCells = 0;

  for (const prompt of prompts) {
    const cells: LlmVisibilityCell[] = [];
    for (const { candidate, llm } of available) {
      try {
        const res = await (llm as {
          chat: (p: unknown) => Promise<{ content: string }>;
        }).chat({
          model: candidate.model,
          system: "",
          messages: [{ role: "user", content: prompt }],
          maxTokens: 700,
          temperature: 0.3,
          enablePromptCaching: false,
        });
        const answer = res.content ?? "";
        const isMentioned = brandTerms.length > 0 && mentions(answer, brandTerms);
        cells.push({
          model: candidate.label,
          mentioned: isMentioned,
          snippet: isMentioned ? findSnippet(answer, brandTerms) : null,
        });
        if (!modelLabels.includes(candidate.label)) modelLabels.push(candidate.label);
        totalCells += 1;
        if (isMentioned) mentionedCount += 1;
      } catch {
        /* transient model error — skip this cell */
      }
    }
    rows.push({ prompt, cells });
  }

  const data: LlmVisibilityData = {
    brandTerms,
    models: modelLabels,
    prompts: rows,
    visibilityRate: totalCells > 0 ? mentionedCount / totalCells : 0,
    fetchedAt: opts.nowIso,
  };

  cache.set(client.id, { at: Date.now(), data });
  return data;
}
