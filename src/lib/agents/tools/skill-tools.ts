import prisma from '@/lib/prisma'
import { executeSkill } from '@/lib/agents/skills/executor'
import type { JsonSchema, ToolDefinition } from './types'
import type { Prisma } from '@prisma/client'

type AgentSkillWithSkill = Prisma.AgentSkillGetPayload<{
  include: { skill: true }
}>

// Tool name prefix avoids collisions with built-in tools and gives the LLM
// a clear "this is a user-defined skill" signal.
const SKILL_TOOL_PREFIX = 'skill__'

function isJsonSchemaObject(value: unknown): value is JsonSchema {
  if (typeof value !== 'object' || value === null) return false
  const v = value as { type?: unknown; properties?: unknown }
  return v.type === 'object' && typeof v.properties === 'object' && v.properties !== null
}

// Convert a single attached skill into a callable agent tool. Each tool wraps
// the standard SkillRun → executeSkill flow so cost, duration, and audit are
// captured the same way as a manual run.
export function buildToolFromSkill(attached: AgentSkillWithSkill): ToolDefinition | null {
  const { skill } = attached
  if (!skill || !skill.enabled || !attached.enabled) return null

  // Skip composer-internal skills — they're meant for the client-update
  // pipeline, not for free-form agent calls.
  if (skill.name.startsWith('client-update-')) return null

  const parameters = isJsonSchemaObject(skill.inputSchema)
    ? skill.inputSchema
    : ({ type: 'object', properties: {}, required: [] } as JsonSchema)

  return {
    name: `${SKILL_TOOL_PREFIX}${skill.name}`,
    description: `${skill.displayName}: ${skill.description}`,
    // HTTP skills hit external services and may have side effects → require
    // user confirmation in the UI before running. PROMPT_ONLY skills are
    // pure LLM calls scoped to this client → safe to auto-run.
    requiresConfirm: skill.skillType === 'HTTP',
    parameters,
    handler: async (args, ctx) => {
      const run = await prisma.skillRun.create({
        data: {
          clientId: ctx.clientId,
          agentId: ctx.agentId,
          conversationId: ctx.conversationId,
          skillId: skill.id,
          skillName: skill.name,
          input: args as Prisma.InputJsonValue,
          status: 'QUEUED',
          origin: ctx.origin,
        },
      })

      const out = await executeSkill(run.id)

      if (!out.success) {
        return {
          summary: `Skill "${skill.displayName}" failed: ${out.error ?? 'unknown error'}`,
          data: { skillRunId: run.id, error: out.error },
        }
      }

      // Format result for the model. Strings come back verbatim; objects get
      // JSON-stringified up to a sane size so the agent can reason about
      // structured responses (HTTP skill bodies, etc.).
      let summary: string
      const result = out.result
      if (typeof result === 'string') {
        summary = result
      } else if (result == null) {
        summary = `Skill "${skill.displayName}" completed (no output)`
      } else {
        const json = JSON.stringify(result, null, 2)
        summary = json.length > 4000 ? `${json.slice(0, 4000)}\n…(truncated)` : json
      }

      return {
        summary,
        data: { skillRunId: run.id, durationMs: out.durationMs, result },
      }
    },
  }
}

/**
 * Resolve attached skills for an agent and return one ToolDefinition per
 * runnable skill. Returns [] if the agent has none attached or tool-use is
 * disabled.
 */
export async function getAttachedSkillTools(agentId: string): Promise<ToolDefinition[]> {
  const attached = await prisma.agentSkill.findMany({
    where: { agentId, enabled: true },
    include: { skill: true },
  })
  return attached
    .map(buildToolFromSkill)
    .filter((t): t is ToolDefinition => t !== null)
}
