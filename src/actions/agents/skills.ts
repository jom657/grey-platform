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
  skillType: z.enum(['PROMPT_ONLY', 'HTTP', 'CHAIN']),
  promptTemplate: z.string().optional(),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
  httpUrlTemplate: z.string().url().optional().or(z.string().includes('{{').optional()),
  httpHeaders: z.record(z.string(), z.string()).optional(),
  httpBodyTemplate: z.string().optional(),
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

  revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  return { success: true }
}

export async function detachSkill(agentId: string, skillId: string) {
  await requireAdminOrManager()
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })

  await prisma.agentSkill.deleteMany({ where: { agentId, skillId } })

  revalidatePath(`/agents/clients/${agent.clientId}/agents/${agentId}/settings`)
  return { success: true }
}

// Run a skill manually (returns skillRunId for polling)
export async function runSkill(params: {
  skillId: string
  clientId: string
  agentId?: string
  conversationId?: string
  input: Record<string, unknown>
}) {
  await requireAdminOrManager()
  const skill = await prisma.skill.findUniqueOrThrow({ where: { id: params.skillId } })

  const run = await prisma.skillRun.create({
    data: {
      clientId: params.clientId,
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
