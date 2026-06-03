import { getProvider } from '@/lib/agents/providers'
import { getComposerLLMConfig } from './composer-agent'
import type { TaskBreakdownEntry, DraftLink } from './types'

export interface AssemblyParsed {
  subject: string
  bodyMarkdown: string
  links: DraftLink[]
  suggestedAttachmentIds: string[]
}

export function parseAssemblyResponse(raw: string): AssemblyParsed | null {
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (typeof obj.subject !== 'string' || typeof obj.bodyMarkdown !== 'string') return null

  const links: DraftLink[] = Array.isArray(obj.links)
    ? obj.links.flatMap((l) => {
        if (typeof l === 'object' && l !== null) {
          const ll = l as Record<string, unknown>
          if (typeof ll.label === 'string' && typeof ll.url === 'string') {
            return [{ label: ll.label, url: ll.url }]
          }
        }
        return []
      })
    : []

  const suggestedAttachmentIds: string[] = Array.isArray(obj.suggestedAttachmentIds)
    ? obj.suggestedAttachmentIds.filter((s): s is string => typeof s === 'string')
    : []

  return { subject: obj.subject, bodyMarkdown: obj.bodyMarkdown, links, suggestedAttachmentIds }
}

export interface AssemblyInput {
  clientName: string
  toneOfVoice: string | null
  targetAudience: string | null
  agencyName: string
  triggeredByName: string | null
  taskBreakdown: TaskBreakdownEntry[]
  patternStatements: Array<{ taskId: string; skillId: string; text: string }>
  candidateAttachmentIds: string[]
  candidateLinks: DraftLink[]
}

export async function runFinalAssembly(input: AssemblyInput): Promise<AssemblyParsed> {
  const completed = input.taskBreakdown.filter((t) => t.category === 'completed')
  const ongoing = input.taskBreakdown.filter((t) => t.category === 'ongoing')
  const issues = input.taskBreakdown.filter((t) => t.category === 'issue')

  const completedSection = completed
    .map((t) => {
      const stmts = input.patternStatements
        .filter((s) => s.taskId === t.taskId)
        .map((s) => s.text)
        .join('\n')
      return `- ${t.taskTitle}\n${stmts || '  (no pattern statement — describe briefly in the agency voice)'}`
    })
    .join('\n\n')
  const ongoingSection = ongoing
    .map(
      (t) =>
        `- ${t.taskTitle} (${t.subtasksDone}/${t.subtasksTotal} steps done)\n  Completed steps: ${
          t.completedSubtaskTitles.join(', ') || 'none yet'
        }`
    )
    .join('\n')
  const issuesSection = issues.map((t) => `- ${t.taskTitle} (column: ${t.columnName})`).join('\n')

  const userPrompt = `Client: ${input.clientName}
Tone: ${input.toneOfVoice ?? 'professional, friendly'}
Audience: ${input.targetAudience ?? 'small-business owner'}
Agency: ${input.agencyName}
Reporter: ${input.triggeredByName ?? 'the team'}

Completed tasks (with pre-written voice statements):
${completedSection || '(none)'}

In-progress tasks:
${ongoingSection || '(none)'}

Issues:
${issuesSection || '(none)'}

Candidate links the email could reference: ${JSON.stringify(input.candidateLinks)}
Candidate attachment IDs available: ${JSON.stringify(input.candidateAttachmentIds)}

Return ONE JSON object with keys: subject (string), bodyMarkdown (string),
links (array of {label, url}), suggestedAttachmentIds (array of attachment id strings).
Use the pre-written voice statements verbatim where given. Do NOT include a greeting
("Hi {name},") and do NOT include a sign-off line ("Best, ..."). The email template
adds both. Start the body directly with a short warm intro paragraph, then weave the
per-task explanations in. End the body with a closing thought (no signature).
No code fences, no commentary outside the JSON.`

  try {
    const config = await getComposerLLMConfig()
    const provider = await getProvider(config.provider)
    const result = await provider.chat({
      model: config.model,
      system: `${config.systemPrompt}\n\nFor this turn: compose ONE client progress email in JSON only.`,
      messages: [{ role: 'user', content: userPrompt }],
      maxTokens: config.maxTokens,
      temperature: config.temperature,
      enablePromptCaching: false,
      signal: AbortSignal.timeout(90_000),
    })

    const parsed = parseAssemblyResponse(result.content)
    if (parsed) return parsed
    console.warn(
      '[client-update] final-assembly: LLM returned content that did not parse as JSON. Raw output:',
      result.content?.slice(0, 500),
    )
  } catch (err) {
    console.warn(
      '[client-update] final-assembly: LLM call threw —',
      err instanceof Error ? err.message : String(err),
    )
  }

  // Fallback: build a usable draft from the data we have. This is what the
  // member sees if the assembly LLM fails — better than a one-line stub.
  const completedLines = completed
    .map((t) => {
      const stmts = input.patternStatements
        .filter((s) => s.taskId === t.taskId)
        .map((s) => s.text)
        .join('\n')
      return stmts
        ? `**${t.taskTitle}**\n\n${stmts}`
        : `**${t.taskTitle}** — completed.`
    })
    .join('\n\n')
  const ongoingLines = ongoing
    .map(
      (t) =>
        `**${t.taskTitle}** — ${t.subtasksDone} of ${t.subtasksTotal} steps done${
          t.completedSubtaskTitles.length
            ? ` (${t.completedSubtaskTitles.join('; ')})`
            : ''
        }`,
    )
    .join('\n\n')
  const issueLines = issues.map((t) => `**${t.taskTitle}** — flagged.`).join('\n\n')

  const intro = `Quick progress update on the work we've delivered for you.`
  const sections: string[] = [intro]
  if (completedLines) sections.push(`### What we completed\n\n${completedLines}`)
  if (ongoingLines) sections.push(`### What's in progress\n\n${ongoingLines}`)
  if (issueLines) sections.push(`### Heads up\n\n${issueLines}`)
  // No sign-off — the email template adds "Best, {agency}" automatically.
  sections.push(`Reach out if you have questions on any of the above.`)

  return {
    subject: `${input.clientName} — Progress Update`,
    bodyMarkdown: sections.join('\n\n'),
    links: input.candidateLinks,
    suggestedAttachmentIds: input.candidateAttachmentIds,
  }
}
