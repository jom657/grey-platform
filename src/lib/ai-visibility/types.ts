// Shapes of an AI visibility check (AiVisibilityRun.results) and of one engine answer.
import { z } from "zod";

export const ENGINES = ["chatgpt", "gemini", "ai_mode"] as const;
export type AiEngine = (typeof ENGINES)[number];

/** Engine names may be shown to clients (Jom, 2026-12-11); provider and model names never are. */
export const ENGINE_LABELS: Record<AiEngine, string> = {
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  ai_mode: "Google AI Mode",
};

/** One engine's answer, normalised from the provider response (no model name kept). */
export type EngineAnswer = {
  text: string;
  links: { url: string; domain: string; title: string | null }[];
  entities: { title: string; domains: string[] }[];
};

export type AiQuestion = { text: string; service: string; city: string | null };

export type AiCell = {
  engine: AiEngine;
  status: "ok" | "error";
  found: boolean;
  how: "link" | "name" | null;
  snippet: string | null;
  named: string[];
  sources: string[];
};

export type AiQuestionResult = AiQuestion & { cells: AiCell[] };

export type AiVisibilityResults = {
  v: 1;
  brand: { names: string[]; domain: string | null };
  questions: AiQuestionResult[];
  engines: { engine: AiEngine; answers: number; found: number }[];
};

const engine = z.enum(ENGINES);
const cell = z.object({
  engine,
  status: z.enum(["ok", "error"]),
  found: z.boolean(),
  how: z.enum(["link", "name"]).nullable(),
  snippet: z.string().nullable(),
  named: z.array(z.string()),
  sources: z.array(z.string()),
});
const resultsSchema = z.object({
  v: z.literal(1),
  brand: z.object({ names: z.array(z.string()), domain: z.string().nullable() }),
  questions: z.array(z.object({ text: z.string(), service: z.string(), city: z.string().nullable(), cells: z.array(cell) })),
  engines: z.array(z.object({ engine, answers: z.number(), found: z.number() })),
});

/** Stored results, or null when missing or malformed. */
export function parseResults(json: unknown): AiVisibilityResults | null {
  const r = resultsSchema.safeParse(json);
  return r.success ? (r.data as AiVisibilityResults) : null;
}
