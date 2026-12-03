import prisma from '@/lib/prisma'
import { assertSafeUrl, fillTemplate } from '@/lib/agents/security/sandbox'
import { getProvider } from '@/lib/agents/providers'
import { getSystemDefaultLLM } from '@/lib/agents/system-defaults'
import { extractUrl, extractTxt } from '@/lib/agents/ingestion/extractors/url'
import { extractPdf } from '@/lib/agents/ingestion/extractors/pdf'
import { extractDocx } from '@/lib/agents/ingestion/extractors/docx'
import { extractXlsx } from '@/lib/agents/ingestion/extractors/xlsx'
import { extractAudio, extractVideo } from '@/lib/agents/ingestion/extractors/video'
import { readFile } from 'fs/promises'
import type { Prisma } from '@prisma/client'
import type { SkillVariable, ChainStep } from '@/actions/agents/skills'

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
  include: { skill: true; agent: true; clientAccount: true; automation: true }
}>

export interface ExecuteSkillOptions {
  /**
   * When true, prompt-skill model resolution skips both the skill-level
   * override AND the calling agent's model, falling straight to the
   * admin-set System Default LLM. The scheduler passes this so
   * scheduled runs are always governed by one knob admins control in
   * `/agents/settings`, not by per-skill or per-agent surprises.
   */
  forceSystemDefault?: boolean
  /**
   * Automations and Tools pass this: PROMPT_ONLY skills (including chain
   * steps) run one `claude -p` on the Claude Code sidecar (Max subscription)
   * instead of the provider API, with no API fallback. AI Agents runs leave it
   * off and keep using the provider layer.
   */
  viaSidecar?: boolean
}

export async function executeSkill(
  skillRunId: string,
  options: ExecuteSkillOptions = {},
): Promise<SkillOutput> {
  const run: SkillRunWithRelations = await prisma.skillRun.findUniqueOrThrow({
    where: { id: skillRunId },
    include: { skill: true, agent: true, clientAccount: true, automation: true },
  })

  await prisma.skillRun.update({
    where: { id: skillRunId },
    data: { status: 'RUNNING', startedAt: new Date() },
  })

  const startMs = Date.now()

  try {
    const rawInput = run.input as SkillInput
    // Resolve url/file inputs into plain text BEFORE the existing executor
    // sees them, so prompt/HTTP templates only ever interpolate strings.
    const schema = Array.isArray(run.skill?.inputSchema)
      ? (run.skill!.inputSchema as unknown as SkillVariable[])
      : []
    const input = await resolveInputs(rawInput, schema)
    let result: unknown

    if (run.skill?.skillType === 'PROMPT_ONLY') {
      result = await executePromptSkill(run, input, options)
    } else if (run.skill?.skillType === 'HTTP') {
      result = await executeHttpSkill(run, input)
    } else if (run.skill?.skillType === 'CHAIN') {
      result = await executeChainSkill(run, input, options)
    } else if (run.skill?.skillType === 'CLAUDE_CODE') {
      const { executeClaudeCodeSkill } = await import('./sidecar')
      result = await executeClaudeCodeSkill(run, input)
    } else {
      throw new Error(`Unsupported skill type: ${run.skill?.skillType}`)
    }

    const durationMs = Date.now() - startMs
    await prisma.skillRun.update({
      where: { id: skillRunId },
      data: { status: 'COMPLETED', output: { result } as import('@prisma/client').Prisma.InputJsonValue, completedAt: new Date(), durationMs },
    })

    // A later successful run is the Fix for its automation's failure (Run now
    // included): clear it now. Background, never fails the run.
    if (run.automationId) {
      void import('@/lib/platform-health/after-fix')
        .then((m) => m.reconcileAfterFix([`run:${run.clientAccountId ?? 'none'}:${run.automationId}`]))
        .catch(() => {})
    }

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

const PROMPT_SKILL_SYSTEM =
  'You are a precise assistant executing a task. Return only the requested output, no preamble. ' +
  'Format your response with Markdown: use ## or ### for section headings, "-" for bullet lists, ' +
  '"1." for numbered lists, and **bold** for emphasis. If the user prompt specifies a format, follow it exactly.'

async function executePromptSkill(
  run: SkillRunWithRelations,
  input: SkillInput,
  options: ExecuteSkillOptions = {},
): Promise<string> {
  const skill = run.skill!
  if (!skill.promptTemplate) throw new Error('PROMPT_ONLY skill has no promptTemplate')

  const prompt = fillTemplate(skill.promptTemplate, input)

  if (options.viaSidecar) {
    const { runSidecarPrompt } = await import('./sidecar')
    const out = await runSidecarPrompt({
      runId: run.id,
      skillName: skill.name,
      prompt: `${PROMPT_SKILL_SYSTEM}\n\n${prompt}`,
    })
    return out.trim()
  }

  // Resolve provider + model. Normal precedence: skill-level overrides win,
  // then the calling agent, then the admin-editable system default. When
  // `forceSystemDefault` is set (scheduler-triggered runs) we skip the
  // first two and always use the system default — admins control all
  // unattended runs from one place that way.
  const systemDefault = await getSystemDefaultLLM()
  const providerName = (options.forceSystemDefault
    ? systemDefault.provider
    : (skill.providerOverride ??
        run.agent?.provider ??
        systemDefault.provider)) as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'
  const model = options.forceSystemDefault
    ? systemDefault.model
    : (skill.modelOverride ?? run.agent?.model ?? systemDefault.model)

  const provider = await getProvider(providerName)
  const result = await provider.chat({
    model,
    system: PROMPT_SKILL_SYSTEM,
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 2048,
    temperature: 0.3,
    enablePromptCaching: false,
    // Mirrors the HTTP path's timeout (skill.maxExecutionMs ?? 30_000): without
    // this, a hung upstream LLM call waits the SDK default 10-minute timeout,
    // which is what was making composer pipelines hang for 5+ minutes in prod.
    signal: AbortSignal.timeout(skill.maxExecutionMs ?? 60_000),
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

// File-input shape (what test runner / future agent calls produce):
// { path: string, mimeType: string, originalName?: string }
interface FileInputValue {
  path: string
  mimeType: string
  originalName?: string
}

function isFileInputValue(v: unknown): v is FileInputValue {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { path?: unknown }).path === 'string' &&
    typeof (v as { mimeType?: unknown }).mimeType === 'string'
  )
}

async function extractFromFile(file: FileInputValue): Promise<string> {
  const buf = await readFile(file.path)
  const mt = file.mimeType.toLowerCase()
  if (mt === 'application/pdf') return extractPdf(buf)
  if (mt === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return extractDocx(buf)
  }
  if (
    mt === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mt === 'application/vnd.ms-excel'
  ) {
    return extractXlsx(buf)
  }
  if (mt.startsWith('text/')) return extractTxt(buf)
  if (mt.startsWith('audio/')) return extractAudio(file.path)
  if (mt.startsWith('video/')) return extractVideo(file.path)
  throw new Error(`Unsupported file MIME type: ${file.mimeType}`)
}

// Resolve a chain-step binding string against (chain inputs, prior outputs).
// Strings beginning with `$` are treated as references; everything else is a
// literal value passed through verbatim.
function resolveBinding(
  binding: string,
  chainInputs: SkillInput,
  stepOutputs: unknown[],
): unknown {
  if (typeof binding !== 'string' || !binding.startsWith('$')) return binding

  if (binding === '$prev') {
    return stepOutputs[stepOutputs.length - 1] ?? ''
  }

  // $inputs.<field>
  const inputsMatch = binding.match(/^\$inputs\.([a-zA-Z0-9_]+)$/)
  if (inputsMatch) return chainInputs[inputsMatch[1]] ?? ''

  // $steps[N].output
  const stepsMatch = binding.match(/^\$steps\[(\d+)\]\.output$/)
  if (stepsMatch) {
    const idx = Number(stepsMatch[1])
    return stepOutputs[idx] ?? ''
  }

  // Unknown $ syntax — pass through literally so authoring mistakes are
  // visible in the prompt rather than silently swallowed.
  return binding
}

async function executeChainSkill(
  run: SkillRunWithRelations,
  chainInputs: SkillInput,
  options: ExecuteSkillOptions = {},
): Promise<{ steps: Array<{ skillName: string; result: unknown; durationMs: number }>; final: unknown }> {
  const skill = run.skill!
  const steps = Array.isArray(skill.chainSteps)
    ? (skill.chainSteps as unknown as ChainStep[])
    : []
  if (steps.length === 0) throw new Error('CHAIN skill has no steps configured')

  const stepOutputs: unknown[] = []
  const stepRecords: Array<{ skillName: string; result: unknown; durationMs: number }> = []

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    const subSkill = await prisma.skill.findUnique({ where: { id: step.skillId } })
    if (!subSkill) {
      throw new Error(`Chain step ${i + 1} references unknown skill: ${step.skillName}`)
    }
    if (subSkill.skillType === 'CHAIN') {
      throw new Error(`Chain step ${i + 1} cannot reference another chain ("${subSkill.name}")`)
    }

    // Resolve each sub-skill input from its binding expression.
    const subInput: SkillInput = {}
    for (const [field, binding] of Object.entries(step.inputBindings ?? {})) {
      subInput[field] = resolveBinding(binding, chainInputs, stepOutputs)
    }

    const subRun = await prisma.skillRun.create({
      data: {
        clientId: run.clientId,
        clientAccountId: run.clientAccountId,
        agentId: run.agentId,
        conversationId: run.conversationId,
        skillId: subSkill.id,
        skillName: subSkill.name,
        input: subInput as Prisma.InputJsonValue,
        status: 'QUEUED',
      },
    })

    const out = await executeSkill(subRun.id, options)
    if (!out.success) {
      throw new Error(`Chain step ${i + 1} ("${subSkill.name}") failed: ${out.error ?? 'unknown'}`)
    }

    stepOutputs.push(out.result)
    stepRecords.push({
      skillName: subSkill.name,
      result: out.result,
      durationMs: out.durationMs,
    })
  }

  return {
    steps: stepRecords,
    final: stepOutputs[stepOutputs.length - 1],
  }
}

// Walk the inputSchema. For each field of type 'url' or 'file', replace
// the input value with its extracted text representation. All other types
// pass through unchanged. Throws on extraction failure so the SkillRun
// fails loudly with a useful error.
async function resolveInputs(
  input: SkillInput,
  schema: SkillVariable[],
): Promise<SkillInput> {
  if (schema.length === 0) return input

  const resolved: SkillInput = { ...input }
  for (const field of schema) {
    const value = resolved[field.name]
    if (value === undefined || value === null || value === '') continue

    if (field.type === 'url') {
      if (typeof value !== 'string') {
        throw new Error(`Field "${field.name}" expected URL string`)
      }
      resolved[field.name] = await extractUrl(value)
    } else if (field.type === 'file') {
      if (!isFileInputValue(value)) {
        throw new Error(
          `Field "${field.name}" expected file input { path, mimeType }`,
        )
      }
      resolved[field.name] = await extractFromFile(value)
    }
  }
  return resolved
}
