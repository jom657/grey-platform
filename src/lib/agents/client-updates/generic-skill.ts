import prisma from '@/lib/prisma'

export const GENERIC_SKILL_NAME = 'client-update-generic'

const GENERIC_PROMPT_TEMPLATE = `You are explaining a completed task to the client in the agency's voice.

Task title: {{task_title}}
Task description: {{task_description}}
Completed sub-steps: {{completed_subtasks}}
Client name: {{client_name}}
Tone of voice (use this): {{tone_of_voice}}

Write 2-3 sentences in client-friendly plain language that:
1. Explains WHAT was done (not just the title — describe what it covers and what was built/configured/written/optimized).
2. Explains WHY it matters for their business (the impact or benefit they get).
3. Mentions any visible result or where they can see it (if applicable).

Do NOT start with the task title — just the explanation. No bullet points. No marketing fluff. No greetings or sign-offs (those are added elsewhere). Output only the explanation, nothing else.`

let cachedId: string | null = null

/**
 * Returns the id of the global generic-fallback pattern skill, creating it
 * lazily on first call. The composer applies this to any completed task
 * that the pattern selector didn't match against a specific skill — so
 * every completed task always gets a real explanation.
 */
export async function getOrCreateGenericPatternSkill(): Promise<string> {
  if (cachedId) {
    const stillExists = await prisma.skill.findUnique({
      where: { id: cachedId },
      select: { id: true, enabled: true },
    })
    if (stillExists?.enabled) return cachedId
    cachedId = null
  }
  const existing = await prisma.skill.findUnique({
    where: { name: GENERIC_SKILL_NAME },
  })
  if (existing) {
    cachedId = existing.id
    return existing.id
  }
  const created = await prisma.skill.create({
    data: {
      name: GENERIC_SKILL_NAME,
      displayName: 'Client Update — Generic Task Explainer',
      description:
        'Fallback pattern. Applied to every completed task that no specialized client-update-* skill matches. Produces a 2-3 sentence client-friendly explanation of what was done, why it matters, and any visible result.',
      skillType: 'PROMPT_ONLY',
      isBuiltIn: true,
      promptTemplate: GENERIC_PROMPT_TEMPLATE,
      inputSchema: {
        type: 'object',
        properties: {
          task_title: { type: 'string' },
          task_description: { type: 'string' },
          completed_subtasks: { type: 'string' },
          client_name: { type: 'string' },
          tone_of_voice: { type: 'string' },
        },
        required: ['task_title'],
      },
      enabled: true,
    },
  })
  cachedId = created.id
  return created.id
}
