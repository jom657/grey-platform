# AI Visibility (LLM brand visibility) — Design

**Date:** 2026-06-24
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 2 #14 of the Analytics SEO roadmap (`docs/analytics-seo-progress.md`)

## Goal

A single-client **"AI Visibility"** tab that asks LLMs realistic consumer
discovery questions and reports whether the client's brand appears in the
answers — a prompt × model visibility matrix. Reuses the agents-module LLM
infrastructure (existing keys), no new external account.

## Honesty caveats (surfaced in the UI)

- **Training-knowledge proxy:** querying our own Anthropic/OpenAI/OpenRouter keys
  measures whether a model's *training knowledge* recommends the brand — NOT live
  ChatGPT-with-browsing, Perplexity, or Google AI Overviews (those need
  web-browsing / SERP scraping). A real but narrower signal.
- **No location data:** magnet `clients` has only `business_name`, `website`,
  `services` (free text) — no city/category. Prompts are category-level, not
  geo-specific.

## Approach

Client-side on-demand panel (slow: several LLM calls), like Site Health. Cached
24h per client (training answers change slowly) with a Refresh (bypass-cache)
button. All LLM work server-side via `getProvider(provider).chat(...)`, which
resolves keys from the ApiKey table → env fallback and **throws when a provider
key is missing** (we catch → skip that model).

## Data layer — `src/lib/agents/llm-visibility/index.ts`

Types (exported, reused by the action + view):
```ts
export type LlmVisibilityCell = { model: string; mentioned: boolean; snippet: string | null };
export type LlmVisibilityPromptRow = { prompt: string; cells: LlmVisibilityCell[] };
export type LlmVisibilityData = {
  brandTerms: string[];
  models: string[];                 // labels of models actually queried
  prompts: LlmVisibilityPromptRow[];
  visibilityRate: number;           // mentioned cells / total cells, 0..1
  fetchedAt: string;
};
export type LlmVisibilityResult =
  | { configured: false; reason: "no-llm" | "no-website" | "magnet-missing" }
  | ({ configured: true } & LlmVisibilityData);
```

Functions:
- `deriveBrandTerms(name, website)` — name tokens (len ≥ 3, minus a small
  stoplist) + domain label. Local copy of the GSC branded-split idea.
- `generatePrompts(client)` — one call to the **System Default LLM**
  (`getSystemDefaultLLM()`): "produce 4 short consumer questions someone would
  ask an AI to find a business like this," output a JSON array of strings.
  Defensive parse; on failure fall back to templates derived from `services` /
  `business_name` (e.g. `best {category} companies`, `top {category} near me`).
- `CANDIDATE_MODELS` = `[{ANTHROPIC, claude-haiku-4-5-20251001, "Claude Haiku"},
  {OPENAI, gpt-4.1-mini, "GPT-4.1 mini"}, {OPENROUTER, google/gemini-2.0-flash,
  "Gemini 2.0 Flash"}]`. At run time, `getProvider` each once to see which keys
  resolve; keep the available set (if none, fall back to the System Default LLM
  as a single model).
- `buildVisibility(client, { bypassCache })` — generate prompts, then for each
  prompt × available model call `chat({ model, system: "", messages:[{user:
  prompt}], maxTokens: 700, temperature: 0.3 })`. For each answer,
  **substring-match** any brand term (case-insensitive) → `mentioned`; snippet =
  first sentence containing a term. Compute `visibilityRate`. 24h in-memory cache
  keyed by client id (bypassable). Model calls that throw → cell `mentioned:false,
  snippet:"(model unavailable)"` is NOT added; instead the model is dropped from
  the run if it errors on the first prompt.

## Server action — `src/actions/analytics.ts` `getLlmVisibility(magnetClientId, { bypassCache })`

- `requireAnalyticsAccess()` + scope check (like `getSiteHealth`).
- `!isMagnetConfigured()` → `{configured:false, reason:"magnet-missing"}`.
- `SELECT business_name, website, services FROM clients WHERE id=$1`; no website
  AND no business_name → can't build → `{configured:false, reason:"no-website"}`.
- Try `buildVisibility`; if it throws because no LLM key is configured anywhere →
  `{configured:false, reason:"no-llm"}`. Else `{configured:true, ...data}`.

## View — `src/components/analytics/source-views/LlmVisibilityView.tsx`

`"use client"`, props `{ magnetClientId, meta, scopeLabel }`. `useEffect` →
`useTransition` → `getLlmVisibility`. Refresh button (bypassCache). States:
- Loading (~10–30s spinner, "querying models…").
- Not-configured: tailored note (`no-llm` → "configure an LLM key at
  /agents/settings"; `no-website` → "add a business name/website").
- Data:
  - Caveat line: "Reflects each model's training-knowledge answers — not live
    ChatGPT / AI Overviews."
  - **Overall visibility** tile (`fmtPct(visibilityRate)`) + per-model rate tiles.
  - **Matrix `TableCard`**: rows = prompts, columns = each model (✓ green /
    ✗ muted), with the matched snippet shown under a mentioned cell (or on a
    detail row). Brand terms shown in the subtitle.

## Tab wiring

- `source-registry.ts` — add `"llmVisibility"` to `SourceId`; `SOURCES` entry
  (label "AI Visibility", short "AI", subtitle "Brand visibility across LLMs",
  `Icon: Sparkles`, `--c-llm` color, **no `detailedKey`** → single-client only).
- `AnalyticsOverviewView.tsx` — add `"llmVisibility"` to the `hiddenIds` set when
  `!filteringByClient`; add the dispatch case passing `magnetClientId`.

## Out of scope (v1)

Real ChatGPT/Perplexity/AI-Overview APIs; geo-specific prompts; admin-defined
prompts + storage; history/trend; per-run cost display; recommendation-rank
(judge call).

## Verification

- `npx tsc --noEmit` clean.
- Single-client → AI Visibility tab: prompts generate, matrix renders with ✓/✗
  per model, overall rate computes; Refresh re-runs. No LLM key → not-configured.
  Portfolio view hides the tab.
