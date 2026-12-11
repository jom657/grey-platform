// Search-backed AI answers for AI visibility: ChatGPT (web search) and Gemini through DataForSEO's
// LLM scraper, Google AI Mode through its SERP API. Live mode, about $0.004 a call. Each answer is
// normalised to text + links + named businesses; model names in the response are dropped.
import { dfsCost, dfsPost } from "./client";
import type { AiEngine, EngineAnswer } from "@/lib/ai-visibility/types";

const US = 2840;
const PATHS: Record<AiEngine, string> = {
  chatgpt: "/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced",
  gemini: "/v3/ai_optimization/gemini/llm_scraper/live/advanced",
  ai_mode: "/v3/serp/google/ai_mode/live/advanced",
};

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === "object") : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function hostFrom(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function toLinks(items: Obj[]): EngineAnswer["links"] {
  return items
    .map((s) => {
      const url = str(s.url);
      const domain = str(s.domain).toLowerCase() || hostFrom(url);
      return { url, domain, title: str(s.title) || null };
    })
    .filter((l) => l.url || l.domain);
}

export function parseChatGpt(result: Obj): EngineAnswer {
  const items = arr(result.items);
  const links = toLinks([...arr(result.sources), ...arr(result.search_results), ...items.flatMap((i) => arr(i.sources))]);
  const entities: EngineAnswer["entities"] = [];
  for (const e of [...arr(result.brand_entities), ...items.flatMap((i) => arr(i.brand_entities))]) {
    const title = str(e.title).trim();
    if (!title) continue;
    entities.push({ title, domains: arr(e.urls).map((u) => str(u.domain).toLowerCase() || hostFrom(str(u.url))).filter(Boolean) });
  }
  for (const i of items.filter((x) => x.type === "chat_gpt_local_businesses")) {
    for (const b of arr(i.items)) {
      const title = str(b.title).trim();
      if (title) entities.push({ title, domains: [str(b.domain).toLowerCase() || hostFrom(str(b.url))].filter(Boolean) });
    }
  }
  const text = str(result.markdown) || items.map((i) => str(i.markdown)).filter(Boolean).join("\n\n");
  return { text, links, entities };
}

export function parseGemini(result: Obj): EngineAnswer {
  const items = arr(result.items);
  const text = str(result.markdown) || items.map((i) => str(i.markdown)).filter(Boolean).join("\n\n");
  return { text, links: toLinks([...arr(result.sources), ...items.flatMap((i) => arr(i.sources))]), entities: [] };
}

/** References can sit on the overview, its elements, or deeper; walk them all. */
function references(node: Obj, out: Obj[] = [], depth = 0): Obj[] {
  if (depth > 4) return out;
  out.push(...arr(node.references));
  for (const child of arr(node.items)) references(child, out, depth + 1);
  return out;
}

export function parseAiMode(result: Obj): EngineAnswer {
  const overview = arr(result.items).find((i) => i.type === "ai_overview");
  if (!overview) return { text: "", links: [], entities: [] };
  const text = str(overview.markdown) || arr(overview.items).map((i) => str(i.markdown) || str(i.text)).filter(Boolean).join("\n\n");
  return { text, links: toLinks(references(overview)), entities: [] };
}

const PARSE: Record<AiEngine, (r: Obj) => EngineAnswer> = { chatgpt: parseChatGpt, gemini: parseGemini, ai_mode: parseAiMode };

function body(engine: AiEngine, keyword: string): Obj[] {
  const base = { keyword, location_code: US, language_code: "en" };
  if (engine === "chatgpt") return [{ ...base, force_web_search: true }];
  if (engine === "ai_mode") return [{ ...base, device: "desktop" }];
  return [base];
}

/** One engine's answer to one question. Throws on a transport, account or task error. */
export async function askEngine(engine: AiEngine, question: string, opts?: { signal?: AbortSignal }): Promise<EngineAnswer & { cost: number | null }> {
  const json = await dfsPost<{ tasks?: { status_code?: number; status_message?: string; result?: Obj[] | null }[] }>(PATHS[engine], body(engine, question), opts);
  const task = json.tasks?.[0];
  if (!task) throw new Error(`AI answer (${engine}): no task in the response`);
  if (typeof task.status_code === "number" && task.status_code >= 40000) {
    throw new Error(`AI answer (${engine}) → ${task.status_code}: ${task.status_message ?? "error"}`);
  }
  const result = task.result?.[0];
  if (!result) throw new Error(`AI answer (${engine}): no result`);
  return { ...PARSE[engine](result), cost: dfsCost(json) };
}
