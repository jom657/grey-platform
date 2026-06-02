import prisma from '@/lib/prisma'
import { getProvider } from '@/lib/agents/providers'
import { getComposerLLMConfig } from './composer-agent'

export function parseSelectorResponse(
  raw: string,
  knownTaskIds: string[],
  knownSkillIds: string[]
): Record<string, string[]> {
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return Object.fromEntries(knownTaskIds.map((t) => [t, []]))
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return Object.fromEntries(knownTaskIds.map((t) => [t, []]))
  }
  const skillSet = new Set(knownSkillIds)
  const result: Record<string, string[]> = {}
  for (const taskId of knownTaskIds) {
    const v = (parsed as Record<string, unknown>)[taskId]
    if (Array.isArray(v)) {
      result[taskId] = v.filter((s): s is string => typeof s === 'string' && skillSet.has(s))
    } else {
      result[taskId] = []
    }
  }
  return result
}

export interface SelectorTaskInput {
  id: string
  title: string
  description: string | null
}

export async function loadCandidatePatternSkills() {
  return prisma.skill.findMany({
    where: {
      enabled: true,
      skillType: 'PROMPT_ONLY',
      name: { startsWith: 'client-update-' },
    },
    select: { id: true, name: true, displayName: true, description: true },
  })
}

export async function selectPatternsForTasks(
  tasks: SelectorTaskInput[]
): Promise<Record<string, string[]>> {
  if (tasks.length === 0) return {}
  const skills = await loadCandidatePatternSkills()
  if (skills.length === 0) return Object.fromEntries(tasks.map((t) => [t.id, []]))

  const skillsBlob = skills
    .map((s) => `- ${s.id}: "${s.displayName}" — ${s.description}`)
    .join('\n')
  const tasksBlob = tasks
    .map((t) => `- ${t.id}: "${t.title}" — ${t.description ?? ''}`)
    .join('\n')

  try {
    const config = await getComposerLLMConfig()
    const provider = await getProvider(config.provider)
    const result = await provider.chat({
      model: config.model,
      system:
        'For each completed task, choose which client-update statement-pattern skills apply. ' +
        'Return JSON only — an object mapping each task id to an array of applicable skill ids. ' +
        'Empty array if none apply. No prose, no code fences.',
      messages: [
        {
          role: 'user',
          content: `Available skills:\n${skillsBlob}\n\nTasks:\n${tasksBlob}\n\nReturn JSON.`,
        },
      ],
      maxTokens: 1024,
      temperature: 0,
      enablePromptCaching: false,
      signal: AbortSignal.timeout(45_000),
    })
    return parseSelectorResponse(
      result.content,
      tasks.map((t) => t.id),
      skills.map((s) => s.id)
    )
  } catch {
    return Object.fromEntries(tasks.map((t) => [t.id, []]))
  }
}
