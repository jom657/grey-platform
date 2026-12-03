import prisma from '@/lib/prisma'
import type { ToolDefinition } from './types'

// ─── listAgents ─────────────────────────────────────────────────────────────
export const listAgents: ToolDefinition = {
  name: 'listAgents',
  description:
    'List all agents that exist for THIS client (the one the user is currently inside). Returns id, name, role, model, enabled. Use this before proposing to create a new agent so you can avoid duplicates.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {},
  },
  handler: async (_args, ctx) => {
    const agents = await prisma.agent.findMany({
      where: { clientId: ctx.clientId },
      orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true, name: true, role: true, model: true, provider: true,
        enabled: true, isBuiltIn: true, avatarEmoji: true,
      },
    })
    if (agents.length === 0) return { summary: 'This client has no agents yet.', data: { agents: [] } }
    const lines = agents.map(
      (a) => `• ${a.avatarEmoji ?? '🤖'} ${a.name} — ${a.role} [${a.provider}/${a.model}]${a.isBuiltIn ? ' (built-in)' : ''}${!a.enabled ? ' (disabled)' : ''}`,
    )
    return {
      summary: `Found ${agents.length} agent(s) for this client:\n${lines.join('\n')}`,
      data: { agents },
    }
  },
}

// ─── listSkills ─────────────────────────────────────────────────────────────
export const listSkills: ToolDefinition = {
  name: 'listSkills',
  description:
    'List all skills available in this app that can be attached to agents. Skills are reusable prompt templates or HTTP integrations. Returns id, name, displayName, description, type.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {},
  },
  handler: async () => {
    const skills = await prisma.skill.findMany({
      where: { enabled: true },
      orderBy: [{ isBuiltIn: 'desc' }, { displayName: 'asc' }],
      select: { id: true, name: true, displayName: true, description: true, skillType: true, isBuiltIn: true },
    })
    if (skills.length === 0) return { summary: 'No skills are defined in this workspace yet.', data: { skills: [] } }
    const lines = skills.map((s) => `• [${s.skillType}] ${s.displayName} (${s.name}) — ${s.description.slice(0, 120)}`)
    return {
      summary: `Found ${skills.length} skill(s):\n${lines.join('\n')}`,
      data: { skills },
    }
  },
}

// ─── createAgent ────────────────────────────────────────────────────────────
const VALID_PROVIDERS = ['ANTHROPIC', 'OPENAI', 'OPENROUTER'] as const

export const createAgent: ToolDefinition = {
  name: 'createAgent',
  description:
    'Create a NEW agent inside this client. Use when the user explicitly asks you to create or set up an agent. Always propose sensible defaults and a complete systemPrompt. The user must approve before this runs.',
  requiresConfirm: true,
  escalate: true,
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Display name, e.g. "Social Caption Writer"' },
      role: { type: 'string', description: 'Short one-line role, e.g. "Writes on-brand social media captions"' },
      description: { type: 'string', description: 'Optional longer description of the agent purpose' },
      systemPrompt: { type: 'string', description: 'Full system prompt — be detailed, on-brand, and specific to the client' },
      avatarEmoji: { type: 'string', description: 'Single emoji for the avatar, e.g. "✍️". Default 🤖' },
      provider: { type: 'string', enum: VALID_PROVIDERS, description: 'LLM provider. Default ANTHROPIC' },
      model: { type: 'string', description: 'Model id, e.g. "claude-haiku-4-5-20251001" or "moonshotai/kimi-k2.6"' },
      temperature: { type: 'number', description: 'Sampling temperature 0-2, default 1.0' },
      maxTokens: { type: 'integer', description: 'Max output tokens per turn, default 4096' },
    },
    required: ['name', 'role', 'systemPrompt', 'model'],
  },
  handler: async (args, ctx) => {
    const provider = (args.provider as typeof VALID_PROVIDERS[number]) ?? 'ANTHROPIC'
    const agent = await prisma.agent.create({
      data: {
        clientId: ctx.clientId,
        name: String(args.name),
        role: String(args.role),
        description: args.description ? String(args.description) : undefined,
        systemPrompt: String(args.systemPrompt),
        avatarEmoji: args.avatarEmoji ? String(args.avatarEmoji) : '🤖',
        provider,
        model: String(args.model),
        temperature: args.temperature !== undefined ? Number(args.temperature) : 1.0,
        maxTokens: args.maxTokens !== undefined ? Number(args.maxTokens) : 4096,
        enableMemory: true,
        enableRag: true,
        enableToolUse: true,
      },
    })
    return {
      summary: `✓ Created agent "${agent.name}" (id: ${agent.id}, model: ${agent.provider}/${agent.model}). It is now available on the client agents page.`,
      data: { agent },
    }
  },
}

// ─── updateAgent ────────────────────────────────────────────────────────────
export const updateAgent: ToolDefinition = {
  name: 'updateAgent',
  description:
    'Update an existing agent in this client (model, prompt, temperature, etc.). Cannot modify the built-in client assistant prompt/name/role. The user must approve before this runs.',
  requiresConfirm: true,
  escalate: true,
  parameters: {
    type: 'object',
    properties: {
      agentId: { type: 'string', description: 'ID of the agent to update — call listAgents first if you do not know it' },
      name: { type: 'string' },
      role: { type: 'string' },
      description: { type: 'string' },
      systemPrompt: { type: 'string' },
      avatarEmoji: { type: 'string' },
      provider: { type: 'string', enum: VALID_PROVIDERS },
      model: { type: 'string' },
      temperature: { type: 'number' },
      maxTokens: { type: 'integer' },
    },
    required: ['agentId'],
  },
  handler: async (args, ctx) => {
    const agentId = String(args.agentId)
    const existing = await prisma.agent.findUnique({ where: { id: agentId }, select: { clientId: true, name: true } })
    if (!existing) throw new Error(`Agent ${agentId} not found`)
    if (existing.clientId !== ctx.clientId) throw new Error('Cannot update an agent from a different client')

    const { updateAgent: updateAgentAction } = await import('@/actions/agents/agents')
    const patch: Record<string, unknown> = {}
    for (const k of ['name', 'role', 'description', 'systemPrompt', 'avatarEmoji', 'model'] as const) {
      if (args[k] !== undefined) patch[k] = String(args[k])
    }
    if (args.provider !== undefined) patch.provider = args.provider
    if (args.temperature !== undefined) patch.temperature = Number(args.temperature)
    if (args.maxTokens !== undefined) patch.maxTokens = Number(args.maxTokens)

    const result = await updateAgentAction(agentId, patch as Parameters<typeof updateAgentAction>[1])
    return {
      summary: `✓ Updated agent "${result.agent.name}" (id: ${result.agent.id}). Changed fields: ${Object.keys(patch).join(', ')}.`,
      data: { agent: result.agent },
    }
  },
}

// ─── attachSkill ────────────────────────────────────────────────────────────
export const attachSkill: ToolDefinition = {
  name: 'attachSkill',
  description:
    'Attach an existing skill to an agent so the agent can call it. Use after listSkills + listAgents. The user must approve before this runs.',
  requiresConfirm: true,
  parameters: {
    type: 'object',
    properties: {
      agentId: { type: 'string', description: 'Target agent id' },
      skillId: { type: 'string', description: 'Skill id (from listSkills)' },
    },
    required: ['agentId', 'skillId'],
  },
  handler: async (args, ctx) => {
    const agentId = String(args.agentId)
    const skillId = String(args.skillId)
    const existing = await prisma.agent.findUnique({ where: { id: agentId }, select: { clientId: true, name: true } })
    if (!existing) throw new Error(`Agent ${agentId} not found`)
    if (existing.clientId !== ctx.clientId) throw new Error('Cannot attach skills to an agent from a different client')

    const skill = await prisma.skill.findUnique({ where: { id: skillId }, select: { displayName: true } })
    if (!skill) throw new Error(`Skill ${skillId} not found`)

    const { attachSkill: attachSkillAction } = await import('@/actions/agents/skills')
    await attachSkillAction(agentId, skillId)
    return {
      summary: `✓ Attached skill "${skill.displayName}" to agent "${existing.name}".`,
      data: { agentId, skillId },
    }
  },
}
