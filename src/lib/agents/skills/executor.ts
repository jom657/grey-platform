import prisma from '@/lib/prisma'
import { assertSafeUrl, fillTemplate } from '@/lib/agents/security/sandbox'
import { getProvider } from '@/lib/agents/providers'
import { getSystemDefaultLLM } from '@/lib/agents/system-defaults'
import type { Prisma } from '@prisma/client'

export interface SkillInput {
  [key: string]: unknown
}

export interface SkillOutput {
  success: boolean
  result?: unknown
  error?: string
  durationMs: number
}

type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true }
}>

export async function executeSkill(skillRunId: string): Promise<SkillOutput> {
  const run: SkillRunWithRelations = await prisma.skillRun.findUniqueOrThrow({
    where: { id: skillRunId },
    include: { skill: true, agent: true },
  })

  await prisma.skillRun.update({
    where: { id: skillRunId },
    data: { status: 'RUNNING', startedAt: new Date() },
  })

  const startMs = Date.now()

  try {
    const input = run.input as SkillInput
    let result: unknown

    if (run.skill?.skillType === 'PROMPT_ONLY') {
      result = await executePromptSkill(run, input)
    } else if (run.skill?.skillType === 'HTTP') {
      result = await executeHttpSkill(run, input)
    } else {
      throw new Error(`Unsupported skill type: ${run.skill?.skillType}`)
    }

    const durationMs = Date.now() - startMs
    await prisma.skillRun.update({
      where: { id: skillRunId },
      data: { status: 'COMPLETED', output: { result } as import('@prisma/client').Prisma.InputJsonValue, completedAt: new Date(), durationMs },
    })

    return { success: true, result, durationMs }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const durationMs = Date.now() - startMs
    await prisma.skillRun.update({
      where: { id: skillRunId },
      data: { status: 'FAILED', error: message, completedAt: new Date(), durationMs },
    })
    return { success: false, error: message, durationMs }
  }
}

async function executePromptSkill(
  run: SkillRunWithRelations,
  input: SkillInput
): Promise<string> {
  const skill = run.skill!
  if (!skill.promptTemplate) throw new Error('PROMPT_ONLY skill has no promptTemplate')

  const prompt = fillTemplate(skill.promptTemplate, input)

  // Resolve provider + model: skill-level overrides win, then SkillRun's
  // attached agent, then the admin-editable system default (NOT a
  // hardcoded constant).
  const systemDefault = await getSystemDefaultLLM()
  const providerName = (skill.providerOverride ??
    run.agent?.provider ??
    systemDefault.provider) as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'
  const model = skill.modelOverride ?? run.agent?.model ?? systemDefault.model

  const provider = await getProvider(providerName)
  const result = await provider.chat({
    model,
    system: 'You are a precise assistant executing a task. Return only the requested output, no preamble.',
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 2048,
    temperature: 0.3,
    enablePromptCaching: false,
  })

  // Update token usage
  await prisma.skillRun.update({
    where: { id: run.id },
    data: { tokensUsed: result.inputTokens + result.outputTokens },
  })

  return result.content
}

async function executeHttpSkill(
  run: SkillRunWithRelations,
  input: SkillInput
): Promise<{ status: number; body: unknown }> {
  const skill = run.skill!
  if (!skill.httpUrlTemplate) throw new Error('HTTP skill has no httpUrlTemplate')

  const url = fillTemplate(skill.httpUrlTemplate, input)

  // SSRF guard — throws if unsafe
  await assertSafeUrl(url)

  const method = (skill.httpMethod ?? 'GET').toUpperCase()
  const rawHeaders = (skill.httpHeaders ?? {}) as Record<string, string>

  // Fill header value templates
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(rawHeaders)) {
    headers[k] = fillTemplate(v, input)
  }

  let body: string | undefined
  if (skill.httpBodyTemplate && method !== 'GET' && method !== 'HEAD') {
    body = fillTemplate(skill.httpBodyTemplate, input)
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'
  }

  const response = await fetch(url, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(skill.maxExecutionMs ?? 30_000),
  })

  let responseBody: unknown
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    responseBody = await response.json()
  } else {
    responseBody = await response.text()
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${typeof responseBody === 'string' ? responseBody.slice(0, 200) : JSON.stringify(responseBody).slice(0, 200)}`)
  }

  return { status: response.status, body: responseBody }
}
