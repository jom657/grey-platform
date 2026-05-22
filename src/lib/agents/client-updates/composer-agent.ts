import prisma from '@/lib/prisma'
import type { Agent } from '@prisma/client'

export const COMPOSER_AGENT_NAME = 'Client Update Composer'
// One-time bootstrap defaults used ONLY when lazy-creating the Composer agent
// row for the very first time. After creation, admins control everything via
// /agents/global/{id}/settings — these constants are NOT consulted again.
const DEFAULT_MODEL = 'claude-haiku-4-5-20251001'
const DEFAULT_PROVIDER: 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER' = 'ANTHROPIC'

const DEFAULT_SYSTEM_PROMPT = `You are the Client Update Composer for a marketing agency.

You analyze a project's tasks (completed, ongoing, blocked), apply pre-trained
voice patterns from agency-defined skills, and assemble a single client-facing
progress email. You always respond in the agency's voice and the client's tone.

Style rules:
- Do NOT include a greeting line ("Hi {name},") OR a sign-off line ("Best, ...")
  — the email template adds both.
- For each completed task, write 2-3 sentences explaining WHAT was done, WHY it
  matters to their business, and any visible result. Be concrete and specific
  to the deliverable type, not generic.
- For ongoing tasks, briefly note what's been done so far and what remains.
- Keep it warm but professional. No marketing buzzwords. No filler.
- Output only the requested structured format — no preamble, no commentary.`.trim()

let cachedAgent: Agent | null = null
let cacheTimestamp = 0
const CACHE_TTL_MS = 60_000

export async function getComposerAgent(): Promise<Agent> {
  const now = Date.now()
  if (cachedAgent && now - cacheTimestamp < CACHE_TTL_MS) {
    return cachedAgent
  }

  const existing = await prisma.agent.findFirst({
    where: { clientId: null, name: COMPOSER_AGENT_NAME },
  })
  if (existing) {
    cachedAgent = existing
    cacheTimestamp = now
    return existing
  }

  // Lazy-create on first use. Concurrency-safe: if two callers race, the
  // second create will still succeed (no unique constraint), but findFirst on
  // next read will pick whichever is older. We could also de-dupe by deleting
  // all-but-oldest on read, but two rows is harmless for a config row.
  const created = await prisma.agent.create({
    data: {
      clientId: null,
      name: COMPOSER_AGENT_NAME,
      role: 'Compose progress updates from project state',
      description:
        'System agent that drafts client update emails. Used by the project AI tab "Send Client Update" flow. Configurable by ADMIN/MANAGER only.',
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      avatarEmoji: '📤',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      temperature: 0.3,
      maxTokens: 2048,
      enableMemory: false,
      enableRag: false,
      enableToolUse: false,
      isBuiltIn: true,
    },
  })
  cachedAgent = created
  cacheTimestamp = now
  return created
}

export interface ComposerLLMConfig {
  // Composer pipeline runs LLM chat completions only — narrow to the LLM
  // providers. Image-only providers (GOOGLE for Gemini image) are not
  // valid here.
  provider: 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
}

/**
 * Resolve the provider+model+temperature the composer pipeline should use.
 * Falls back to defaults if anything is misconfigured.
 */
export async function getComposerLLMConfig(): Promise<ComposerLLMConfig> {
  try {
    const agent = await getComposerAgent()
    // Defense: composer can only run LLM chat — if an admin somehow set
    // the composer agent's provider to GOOGLE (which is image-only),
    // fall back to the safer Anthropic default rather than crash.
    const provider =
      agent.provider === 'GOOGLE'
        ? DEFAULT_PROVIDER
        : (agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER')
    return {
      provider,
      model: agent.model,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      systemPrompt: agent.systemPrompt,
    }
  } catch (err) {
    console.warn('[composer-agent] using fallback config:', err)
    return {
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      temperature: 0.3,
      maxTokens: 2048,
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
    }
  }
}

export function invalidateComposerAgentCache() {
  cachedAgent = null
  cacheTimestamp = 0
}
