import prisma from '@/lib/prisma'
import { executeSkill } from '@/lib/agents/skills/executor'
import { getComposerAgent } from './composer-agent'
import type { UsageOrigin } from '@prisma/client'

export interface PatternExecuteInput {
  clientId: string
  origin: UsageOrigin
  /** For each task, the list of skillIds to run for it. */
  taskSkillMap: Record<string, string[]>
  /** Per-task input passed into each skill's promptTemplate. */
  taskInputs: Record<string, Record<string, unknown>>
}

export interface PatternStatement {
  taskId: string
  skillId: string
  text: string | null
  error?: string
}

export interface PatternExecuteResult {
  statements: PatternStatement[]
}

export async function executePatterns(
  input: PatternExecuteInput
): Promise<PatternExecuteResult> {
  // Flatten into a list of jobs.
  const jobs: Array<{ taskId: string; skillId: string }> = []
  for (const [taskId, skillIds] of Object.entries(input.taskSkillMap)) {
    for (const skillId of skillIds) {
      jobs.push({ taskId, skillId })
    }
  }
  if (jobs.length === 0) return { statements: [] }

  // Look up skill names so we can populate skillName on each SkillRun.
  const skills = await prisma.skill.findMany({
    where: { id: { in: Array.from(new Set(jobs.map((j) => j.skillId))) } },
    select: { id: true, name: true },
  })
  const skillNameById = new Map(skills.map((s) => [s.id, s.name]))

  // Resolve the Composer agent so its provider/model/temperature drive the
  // per-skill LLM calls (executeSkill falls back to run.agent when the skill
  // itself has no providerOverride/modelOverride). Without this, the executor
  // defaults to Anthropic/Haiku regardless of what the admin configured.
  const composer = await getComposerAgent().catch(() => null)

  // Create SkillRun rows up front (queued state), then execute in parallel.
  const runs = await Promise.all(
    jobs.map((job) =>
      prisma.skillRun.create({
        data: {
          clientId: input.clientId,
          agentId: composer?.id ?? null,
          skillId: job.skillId,
          skillName: skillNameById.get(job.skillId) ?? '',
          input: input.taskInputs[job.taskId] as
            | import('@prisma/client').Prisma.InputJsonValue
            | undefined ?? {},
          status: 'QUEUED',
          origin: input.origin,
        },
      })
    )
  )

  const results = await Promise.all(
    runs.map(async (run, i): Promise<PatternStatement> => {
      const job = jobs[i]
      try {
        const out = await executeSkill(run.id)
        if (!out.success || typeof out.result !== 'string') {
          return { taskId: job.taskId, skillId: job.skillId, text: null, error: out.error }
        }
        return { taskId: job.taskId, skillId: job.skillId, text: out.result }
      } catch (err) {
        return {
          taskId: job.taskId,
          skillId: job.skillId,
          text: null,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
  )

  return { statements: results }
}
