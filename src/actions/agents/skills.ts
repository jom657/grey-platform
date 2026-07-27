'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

// A simplified input variable definition stored in inputSchema.
// Types beyond the JSON primitives are sugar that the executor resolves
// before filling the prompt/HTTP template:
//   - 'url'  → fetch + extract text from the URL
//   - 'file' → read the uploaded file + extract text by MIME
// The model only ever sees text; resolution is invisible to the prompt.
export interface SkillVariable {
  name: string
  type: 'string' | 'number' | 'boolean' | 'url' | 'file'
  required: boolean
  description?: string
  // For 'file' type: optional comma-separated MIME-type allowlist (e.g.,
  // "application/pdf,audio/mpeg"). Empty = any.
  acceptedMimeTypes?: string
}

// One step in a CHAIN skill. Binding values use a small DSL the executor
// resolves before invoking the sub-skill:
//   "$inputs.<field>"      → the chain's own input field
//   "$prev"                → the previous step's full output (text)
//   "$steps[N].output"     → step N's output (0-indexed)
//   any other string       → literal value
export interface ChainStep {
  skillId: string
  skillName: string
  // Map sub-skill input field name → binding expression (see DSL above).
  inputBindings: Record<string, string>
}

const skillSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9_]+$/, 'Lowercase letters, numbers, underscores only'),
  displayName: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  skillType: z.enum(['PROMPT_ONLY', 'HTTP', 'CHAIN', 'CLAUDE_CODE']),
  promptTemplate: z.string().optional(),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
  httpUrlTemplate: z.string().url().optional().or(z.string().includes('{{').optional()),
  httpHeaders: z.record(z.string(), z.string()).optional(),
  httpBodyTemplate: z.string().optional(),
  // For CLAUDE_CODE skills: the target skill on the sidecar (folder under the
  // sidecar's .claude/skills/). Required when skillType === 'CLAUDE_CODE'.
  claudeCodeSkillName: z.string().trim().optional(),
  inputSchema: z.unknown(), // stored as JSON (array of SkillVariable)
  // Saved sample input for the Test Run panel — `{ field: value, ... }`
  // matching the inputSchema. Optional and only updated explicitly.
  sampleInput: z.unknown().optional(),
  // For CHAIN skills: ordered list of sub-skill steps with input bindings.
  chainSteps: z.unknown().optional(),
  providerOverride: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']).optional(),
  modelOverride: z.string().optional(),
  maxExecutionMs: z.number().int().min(1000).max(120_000).default(30_000),
})

export async function getSkills() {
  await requireAdminOrManager()
  // Ensure built-in system skills exist before listing — otherwise admins
  // visiting an empty skills library wouldn't see them until something
  // happened to trigger their use.
  const [{ getOrCreateGenericPatternSkill }, { seedSampleSkillsIfMissing }] =
    await Promise.all([
      import('@/lib/agents/client-updates/generic-skill'),
      import('@/lib/agents/skills/sample-skills'),
    ])
  await Promise.all([
    getOrCreateGenericPatternSkill().catch(() => {}),
    seedSampleSkillsIfMissing().catch(() => {}),
  ])
  return prisma.skill.findMany({
    where: { enabled: true },
    orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }],
    include: { _count: { select: { agentSkills: true, runs: true } } },
  })
}

export async function getSkill(id: string) {
  await requireAdminOrManager()
  return prisma.skill.findUnique({ where: { id } })
}

export async function createSkill(data: z.infer<typeof skillSchema>) {
  const { userId } = await requireAdminOrManager()
  const parsed = skillSchema.parse(data)

  if (parsed.skillType === 'CLAUDE_CODE' && !parsed.claudeCodeSkillName) {
    return { error: 'Claude Code skill name is required for CLAUDE_CODE skills' }
  }

  const existing = await prisma.skill.findUnique({ where: { name: parsed.name } })
  if (existing) return { error: `A skill named "${parsed.name}" already exists` }

  const skill = await prisma.skill.create({
    data: {
      ...parsed,
      isBuiltIn: false,
      inputSchema: (parsed.inputSchema as object) ?? [],
      sampleInput:
        parsed.sampleInput !== undefined ? (parsed.sampleInput as object) : undefined,
      chainSteps:
        parsed.chainSteps !== undefined ? (parsed.chainSteps as object) : undefined,
      httpHeaders: parsed.httpHeaders ?? {},
      createdById: userId,
    },
  })

  revalidatePath('/agents/skills')
  return { skill }
}

export async function updateSkill(id: string, data: Partial<z.infer<typeof skillSchema>>) {
  await requireAdminOrManager()
  const parsed = skillSchema.partial().parse(data)

  if (parsed.name) {
    const conflict = await prisma.skill.findFirst({ where: { name: parsed.name, NOT: { id } } })
    if (conflict) return { error: `A skill named "${parsed.name}" already exists` }
  }

  const skill = await prisma.skill.update({
    where: { id },
    data: {
      ...parsed,
      inputSchema:
        parsed.inputSchema !== undefined ? (parsed.inputSchema as object) : undefined,
      sampleInput:
        parsed.sampleInput !== undefined ? (parsed.sampleInput as object) : undefined,
      chainSteps:
        parsed.chainSteps !== undefined ? (parsed.chainSteps as object) : undefined,
      httpHeaders: parsed.httpHeaders !== undefined ? parsed.httpHeaders : undefined,
    },
  })

  revalidatePath('/agents/skills')
  return { skill }
}

export async function deleteSkill(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete skills' }
  await prisma.skill.delete({ where: { id } })
  revalidatePath('/agents/skills')
  return { success: true }
}

// AI-assisted rewrite of a skill description. The description is what the LLM
// sees as the tool description when this skill is attached to an agent, so the
// quality of this string directly drives tool-selection accuracy. This action
// takes the admin's draft + the skill's implementation context and returns a
// polished, verb-led, trigger-phrase-rich rewrite using the System Default LLM.
export async function polishSkillDescription(input: {
  description: string
  displayName: string
  skillType: 'PROMPT_ONLY' | 'HTTP' | 'CHAIN' | 'CLAUDE_CODE'
  implementationContext: string
}): Promise<{ polished: string } | { error: string }> {
  await requireAdminOrManager()

  const description = input.description.trim()
  const displayName = input.displayName.trim()
  const implementationContext = input.implementationContext.trim()

  if (!description) return { error: 'Write an initial description first.' }
  if (!implementationContext) {
    return { error: "Fill in the skill's implementation (prompt, URL, or chain steps) first." }
  }

  // Truncate the implementation context so we don't blow the input budget on
  // a 50KB prompt template. The opening 2000 chars carry plenty of signal for
  // the rewriter.
  const truncatedImpl =
    implementationContext.length > 2000
      ? `${implementationContext.slice(0, 2000)}\n…(truncated)`
      : implementationContext

  const { getSystemDefaultLLM } = await import('@/lib/agents/system-defaults')
  const { getProvider } = await import('@/lib/agents/providers')

  const { provider, model } = await getSystemDefaultLLM()

  const systemPrompt = [
    'You refine skill descriptions for an AI agent platform.',
    '',
    'CONTEXT: Each "skill" is a callable tool attached to an agent. When the agent reads a user message, it scans the list of attached skills and picks one based ENTIRELY on each skill\'s display name + description. A weak description means the agent never picks the skill. Your job is to rewrite the description so the agent reliably picks it for the right user messages.',
    '',
    'REQUIREMENTS for the rewrite:',
    '- Start with a verb describing what the skill does (e.g. "Drafts", "Audits", "Generates", "Summarizes", "Responds to").',
    '- Name the trigger phrases or scenarios a user would say to invoke it (e.g. "when the user asks for fresh GBP posts", "when the user pastes a customer review").',
    '- Mention the expected input or context the skill needs.',
    '- One concise paragraph. Under 280 characters total. No bullet lists. No markdown.',
    '- Stay faithful to what the admin wrote and what the implementation actually does — do NOT invent capabilities.',
    '',
    'OUTPUT FORMAT: Return ONLY the polished description text. No preamble, no quotes, no "Here is the rewrite:", no markdown fences. Just the sentence(s).',
  ].join('\n')

  const userPrompt = [
    `Display name: ${displayName || '(empty)'}`,
    `Skill type: ${input.skillType}`,
    '',
    'Admin\'s current description:',
    description,
    '',
    `Implementation (${input.skillType === 'PROMPT_ONLY' ? 'prompt template' : input.skillType === 'HTTP' ? 'URL + body template' : 'chain steps summary'}):`,
    truncatedImpl,
    '',
    'Now rewrite the description following the requirements.',
  ].join('\n')

  try {
    const llm = await getProvider(provider)
    const result = await llm.chat({
      model,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      // Generous budget — reasoning models (Kimi K2.6, DeepSeek R1, o-series)
      // consume most of their tokens on internal thinking and only emit the
      // final answer at the end. A tight 300-500 budget leaves them no room
      // to actually respond. 8k easily covers reasoning + a 280-char polish.
      maxTokens: 8000,
      temperature: 0.4,
      enablePromptCaching: false,
    })

    const rawContent = result.content ?? ''
    console.log('[polishSkillDescription] response:', {
      provider,
      model,
      stopReason: result.stopReason,
      contentLength: rawContent.length,
      contentPreview: rawContent.slice(0, 500),
    })

    let polished = rawContent.trim()
    // Strip code fences first.
    polished = polished
      .replace(/^```[a-z]*\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
    // Strip common preambles the model adds despite the instruction.
    polished = polished
      .replace(/^(?:here(?:'s| is)?(?: the)?(?: polished| improved| refined)?(?: description)?:?\s*)/i, '')
      .replace(/^(?:polished|improved|refined)(?:\s+description)?:?\s*/i, '')
      .replace(/^description:\s*/i, '')
      .trim()
    // Strip wrapping quotes (straight, curly, single).
    if (polished.length > 1) {
      const first = polished[0]
      const last = polished[polished.length - 1]
      if (
        (first === '"' && last === '"') ||
        (first === '“' && last === '”') ||
        (first === "'" && last === "'")
      ) {
        polished = polished.slice(1, -1).trim()
      }
    }

    if (!polished) {
      // Empty after stripping — surface enough to debug. Most common cause:
      // model refusing, returning thinking-only blocks, or stop_reason=max_tokens
      // before any text emitted.
      return {
        error: `AI returned an empty rewrite (stop_reason: ${result.stopReason}, raw length: ${rawContent.length}). Check your System Default LLM at /agents/settings and try again.`,
      }
    }
    return { polished }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error from LLM provider'
    console.error('[polishSkillDescription] LLM error:', message)
    return { error: message }
  }
}

// AI-assisted rewrite of a skill's input variables. The variable list is what
// the agent's LLM uses to extract arguments from the user's chat message when
// it calls the skill — sloppy names ("Post topic" with a space) break the
// `{{variableName}}` substitution, empty descriptions cause hallucinated
// values, and missing variables (referenced in the prompt but not declared)
// silently fail. This action normalizes names to snake_case, fills in
// extraction-friendly descriptions, and can suggest NEW variables based on
// the implementation context (prompt template / URL / chain steps).
//
// Returns the proposed list as `variables` plus optional `notes` describing
// renames or aligned-with-prompt callouts the admin should be aware of. The
// UI shows a diff; the admin accepts or discards as a whole.
export async function polishSkillVariables(input: {
  variables: SkillVariable[]
  displayName: string
  skillType: 'PROMPT_ONLY' | 'HTTP' | 'CHAIN' | 'CLAUDE_CODE'
  implementationContext: string
}): Promise<
  | { variables: SkillVariable[]; notes: string[] }
  | { error: string }
> {
  await requireAdminOrManager()

  if (!Array.isArray(input.variables) || input.variables.length === 0) {
    return { error: 'Add at least one variable first.' }
  }
  const implementationContext = input.implementationContext.trim()
  if (!implementationContext) {
    return { error: "Fill in the skill's implementation first." }
  }

  const truncatedImpl =
    implementationContext.length > 2000
      ? `${implementationContext.slice(0, 2000)}\n…(truncated)`
      : implementationContext

  const { getSystemDefaultLLM } = await import('@/lib/agents/system-defaults')
  const { getProvider } = await import('@/lib/agents/providers')
  const { provider, model } = await getSystemDefaultLLM()

  const systemPrompt = [
    'You refine the input variables of a callable skill on an AI agent platform.',
    '',
    'CONTEXT: Each skill is a tool the agent invokes mid-chat. The variables you produce become the tool\'s parameter schema, which the agent reads to extract argument values from the user\'s message. Bad variable names (spaces, capitals) break the `{{variableName}}` substitution in the implementation. Vague descriptions cause the agent to guess or hallucinate values. Missing variables (referenced in the prompt but not declared) silently fail.',
    '',
    'YOUR JOB:',
    '1. Normalize every variable `name` to snake_case (lowercase letters, digits, underscores only). No spaces, no hyphens, no uppercase.',
    '2. Rewrite every `description` so the agent\'s LLM knows what to extract from the user message and what to do if the user didn\'t provide it. Be concise (one sentence). Lead with WHAT the value is, then HOW to find it. Example: "The service or topic to write posts about. Extract from the user\'s request; if unclear, ask the user." For `url` types, mention that the executor will fetch the page. For `file` types, mention the file is auto-extracted to text.',
    '3. Keep `type` as the admin set it UNLESS it\'s clearly wrong (e.g. count fields should be `number`). Don\'t change `file`/`url` types unless certain.',
    '4. Keep `required` as the admin set it — that\'s their policy choice.',
    '5. If the implementation references `{{xxx}}` placeholders that have no matching declared variable, ADD them to the list as new variables with a sensible name + type + description + required flag. Mark added variables in `notes`.',
    '6. If you rename an existing variable (e.g. "Post topic" → "post_topic"), record the rename in `notes` so the admin knows to update the prompt template.',
    '',
    'OUTPUT FORMAT: A single JSON object, no markdown fences, no preamble:',
    '{',
    '  "variables": [',
    '    { "name": "snake_case_name", "type": "string|number|boolean|url|file", "required": true, "description": "..." }',
    '  ],',
    '  "notes": ["Renamed `Old Name` → `new_name`.", "Added `outbound_link` (referenced in prompt)."]',
    '}',
    '',
    'Notes array can be empty. Variables MUST include every existing one (after polishing) plus any newly suggested ones.',
  ].join('\n')

  const userPrompt = [
    `Display name: ${input.displayName.trim() || '(empty)'}`,
    `Skill type: ${input.skillType}`,
    '',
    `Implementation (${input.skillType === 'PROMPT_ONLY' ? 'prompt template' : input.skillType === 'HTTP' ? 'URL + body template' : 'chain steps summary'}):`,
    truncatedImpl,
    '',
    'Current variables (raw admin input):',
    JSON.stringify(input.variables, null, 2),
    '',
    'Now polish them per the requirements and return the JSON object.',
  ].join('\n')

  try {
    const llm = await getProvider(provider)
    const result = await llm.chat({
      model,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      // Generous budget for reasoning models — see polishSkillDescription
      // comment for context. Variables can be a longer JSON payload, so 16k.
      maxTokens: 16000,
      temperature: 0.3,
      enablePromptCaching: false,
    })

    const rawContent = result.content ?? ''
    console.log('[polishSkillVariables] response:', {
      provider,
      model,
      stopReason: result.stopReason,
      contentLength: rawContent.length,
      contentPreview: rawContent.slice(0, 800),
    })

    // Robust JSON extraction — strip code fences if the model adds them.
    let raw = rawContent.trim()
    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    // Find the outermost JSON object — model may add a leading sentence.
    const firstBrace = raw.indexOf('{')
    const lastBrace = raw.lastIndexOf('}')
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      return {
        error: `AI returned a malformed response (stop_reason: ${result.stopReason}, length: ${rawContent.length}, preview: ${rawContent.slice(0, 120) || '(empty)'}). Try again.`,
      }
    }
    raw = raw.slice(firstBrace, lastBrace + 1)

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (parseErr) {
      console.error('[polishSkillVariables] JSON parse failed:', parseErr, 'raw:', raw.slice(0, 400))
      return { error: 'AI returned invalid JSON. Try again.' }
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as { variables?: unknown }).variables)
    ) {
      return { error: 'AI response missing variables array. Try again.' }
    }

    const polished = parsed as { variables: unknown[]; notes?: unknown[] }

    // Validate + sanitize each variable. Defensive — never trust LLM output.
    const validTypes: SkillVariable['type'][] = ['string', 'number', 'boolean', 'url', 'file']
    const cleaned: SkillVariable[] = []
    for (const v of polished.variables) {
      if (typeof v !== 'object' || v === null) continue
      const obj = v as Record<string, unknown>
      const rawName = typeof obj.name === 'string' ? obj.name : ''
      // Final guardrail: even if the model slipped, force snake_case here.
      const name = rawName
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/_+/g, '_')
      if (!name) continue
      const type = (validTypes as string[]).includes(obj.type as string)
        ? (obj.type as SkillVariable['type'])
        : 'string'
      cleaned.push({
        name,
        type,
        required: typeof obj.required === 'boolean' ? obj.required : true,
        description: typeof obj.description === 'string' ? obj.description.trim() : '',
      })
    }

    if (cleaned.length === 0) {
      return { error: 'AI returned no usable variables. Try again.' }
    }

    const notes = Array.isArray(polished.notes)
      ? polished.notes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      : []

    return { variables: cleaned, notes }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error from LLM provider'
    console.error('[polishSkillVariables] LLM error:', message)
    return { error: message }
  }
}

// Agent ↔ Skill attachment
export async function getAgentSkills(agentId: string) {
  await requireAdminOrManager()
  return prisma.agentSkill.findMany({
    where: { agentId },
    include: { skill: true },
    orderBy: { skill: { displayName: 'asc' } },
  })
}

export async function attachSkill(agentId: string, skillId: string) {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })

  await prisma.agentSkill.upsert({
    where: { agentId_skillId: { agentId, skillId } },
    create: { agentId, skillId, enabled: true },
    update: { enabled: true },
  })

  if (agent.clientId) {
    revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  } else {
    revalidatePath('/agents/global')
  }
  return { success: true }
}

export async function detachSkill(agentId: string, skillId: string) {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })

  await prisma.agentSkill.deleteMany({ where: { agentId, skillId } })

  if (agent.clientId) {
    revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  } else {
    revalidatePath('/agents/global')
  }
  return { success: true }
}

// Run a skill manually (returns skillRunId for polling)
export async function runSkill(params: {
  skillId: string
  clientId?: string
  clientAccountId?: string
  agentId?: string
  conversationId?: string
  input: Record<string, unknown>
}) {
  await requireAdminOrManager()
  if (!params.clientId && !params.clientAccountId) {
    throw new Error('runSkill requires clientId or clientAccountId')
  }
  const skill = await prisma.skill.findUniqueOrThrow({ where: { id: params.skillId } })

  const run = await prisma.skillRun.create({
    data: {
      clientId: params.clientId ?? null,
      clientAccountId: params.clientAccountId ?? null,
      agentId: params.agentId ?? null,
      conversationId: params.conversationId ?? null,
      skillId: params.skillId,
      skillName: skill.name,
      input: params.input as import('@prisma/client').Prisma.InputJsonValue,
      status: 'QUEUED',
    },
  })

  // Queue or run synchronously
  try {
    const { skillRunQueue } = await import('@/lib/agents/queue')
    await skillRunQueue.add('execute-skill', { skillRunId: run.id }, { jobId: run.id })
  } catch {
    const { executeSkill } = await import('@/lib/agents/skills/executor')
    executeSkill(run.id).catch((err: Error) =>
      console.error('[skills] sync run failed:', err.message)
    )
  }

  return { skillRunId: run.id }
}

/**
 * Synchronous test run for the skill builder's Test Run panel. Skips the
 * queue and returns the result directly so the admin sees output inline.
 * Caps the executor's max execution time so a stuck run doesn't hang the UI.
 */
export async function testRunSkill(params: {
  skillId: string
  input: Record<string, unknown>
}) {
  await requireAdminOrManager()
  const skill = await prisma.skill.findUniqueOrThrow({ where: { id: params.skillId } })

  // Test runs aren't tied to a real client. We reuse the first client
  // available for cost attribution. If there are no clients yet, surface a
  // clear message — the SkillRun row requires a clientId FK.
  const anyClient = await prisma.client.findFirst({ select: { id: true } })
  if (!anyClient) {
    return { error: 'Create a client before testing skills (cost attribution requires one).' }
  }

  const run = await prisma.skillRun.create({
    data: {
      clientId: anyClient.id,
      skillId: params.skillId,
      skillName: skill.name,
      input: params.input as import('@prisma/client').Prisma.InputJsonValue,
      status: 'QUEUED',
    },
  })

  const { executeSkill } = await import('@/lib/agents/skills/executor')
  const out = await executeSkill(run.id)
  return { ...out, skillRunId: run.id }
}

/**
 * Save the current Test Run input as the skill's saved sample for one-click
 * reproduction later.
 */
export async function saveSkillSampleInput(skillId: string, sampleInput: Record<string, unknown>) {
  await requireAdminOrManager()
  await prisma.skill.update({
    where: { id: skillId },
    data: { sampleInput: sampleInput as import('@prisma/client').Prisma.InputJsonValue },
  })
  revalidatePath(`/agents/skills/${skillId}/edit`)
  return { success: true }
}

/**
 * List runs for a skill, restricted to runs *not* invoked by an agent
 * conversation. Includes Test Runs, scheduled runs, and manual queue
 * triggers. Agent-invoked runs (which carry a `conversationId`) are
 * intentionally excluded — those are viewable in the chat surface itself.
 *
 * Returns a lightweight projection (no large input/output payloads); the
 * detail view fetches the full row via `getSkillRun` on demand.
 */
export type SkillRunSummary = {
  id: string
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMEOUT'
  queuedAt: Date
  startedAt: Date | null
  completedAt: Date | null
  durationMs: number | null
  tokensUsed: number | null
  costCents: number | null
  errorPreview: string | null
  client: { id: string; name: string } | null
  hasOutput: boolean
}

export async function listOwnedSkillRuns(
  skillId: string,
  opts: { limit?: number } = {}
): Promise<SkillRunSummary[]> {
  await requireAdminOrManager()
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200)

  const runs = await prisma.skillRun.findMany({
    where: { skillId, conversationId: null },
    orderBy: { queuedAt: 'desc' },
    take: limit,
    select: {
      id: true,
      status: true,
      queuedAt: true,
      startedAt: true,
      completedAt: true,
      durationMs: true,
      tokensUsed: true,
      costCents: true,
      error: true,
      output: true,
      client: { select: { id: true, name: true } },
    },
  })

  return runs.map((r) => ({
    id: r.id,
    status: r.status,
    queuedAt: r.queuedAt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    durationMs: r.durationMs,
    tokensUsed: r.tokensUsed,
    costCents: r.costCents,
    errorPreview: r.error ? r.error.slice(0, 200) : null,
    client: r.client,
    hasOutput: r.output != null,
  }))
}

/**
 * Fetch the full payload for one run — input, output, error — for the
 * detail viewer. Restricted to runs without a conversationId so this
 * endpoint can't be used to peek at agent-side chat output.
 */
export async function getSkillRun(runId: string) {
  await requireAdminOrManager()
  const run = await prisma.skillRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      skillId: true,
      skillName: true,
      status: true,
      queuedAt: true,
      startedAt: true,
      completedAt: true,
      durationMs: true,
      tokensUsed: true,
      costCents: true,
      error: true,
      input: true,
      output: true,
      conversationId: true,
      client: { select: { id: true, name: true } },
      skill: { select: { displayName: true } },
    },
  })
  if (!run) return null
  // Defense in depth — never return agent-conversation runs through this
  // endpoint; the chat is their viewer.
  if (run.conversationId) return null
  return run
}
