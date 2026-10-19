import { fillTemplate } from '@/lib/agents/security/sandbox'
import { broadcastRunEvent } from './run-broadcaster'
import { buildClientContextFromBrain, type ContextProfile } from '@/lib/clients/brain-context'
import type { Prisma } from '@prisma/client'

type SkillRunWithRelations = Prisma.SkillRunGetPayload<{
  include: { skill: true; agent: true; clientAccount: true; automation: true }
}>
type SkillInput = Record<string, unknown>

export function parseSseFrames(buffer: string): { frames: object[]; rest: string } {
  const frames: object[] = []
  let rest = buffer
  let idx: number
  while ((idx = rest.indexOf('\n\n')) >= 0) {
    const block = rest.slice(0, idx)
    rest = rest.slice(idx + 2)
    const line = block.split('\n').find((l) => l.startsWith('data:'))
    if (!line) continue
    const json = line.slice(line.indexOf('data:') + 5).trim()
    if (!json) continue
    try {
      frames.push(JSON.parse(json))
    } catch {
      /* skip */
    }
  }
  return { frames, rest }
}

export async function executeClaudeCodeSkill(
  run: SkillRunWithRelations,
  input: SkillInput,
): Promise<string> {
  const skill = run.skill
  if (!skill) throw new Error('CLAUDE_CODE run has no skill')
  if (!skill.claudeCodeSkillName) throw new Error('CLAUDE_CODE skill has no claudeCodeSkillName')
  if (!skill.promptTemplate) throw new Error('CLAUDE_CODE skill has no promptTemplate')

  const filled = fillTemplate(skill.promptTemplate, input)
  const profile = (run.automation?.contextProfile ?? null) as ContextProfile | null
  const brainCtx = buildClientContextFromBrain(run.clientAccount?.brain, profile)
  // Fall back to the legacy aiContext blob when the structured Brain is empty.
  const ctx = brainCtx || run.clientAccount?.aiContext?.trim() || ''
  const prompt = ctx ? `# Client context\n\n${ctx}\n\n---\n\n${filled}` : filled

  return runSidecarPrompt({
    runId: run.id,
    skillName: skill.claudeCodeSkillName,
    prompt,
    onFrame: (frame) => broadcastRunEvent(run.id, frame),
  })
}

/**
 * One `claude -p` call on the sidecar: POST /run, read the SSE stream, return the
 * `done` frame's result (an `error` frame throws). Team-facing only (Max subscription).
 */
export async function runSidecarPrompt(opts: {
  runId: string
  skillName: string
  prompt: string
  onFrame?: (frame: object) => void
  /** "video-editor" runs in the sidecar's herk-edit-kit checkout. */
  workspace?: string
  projectId?: string
}): Promise<string> {
  const url = process.env.CLAUDE_SIDECAR_URL
  const token = process.env.CLAUDE_SIDECAR_TOKEN
  if (!url || !token) {
    throw new Error('Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)')
  }
  const res = await fetch(`${url.replace(/\/$/, '')}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      runId: opts.runId,
      skillName: opts.skillName,
      prompt: opts.prompt,
      ...(opts.workspace ? { workspace: opts.workspace, projectId: opts.projectId } : {}),
    }),
  })
  if (!res.ok || !res.body) {
    throw new Error(`Sidecar responded ${res.status} ${res.statusText}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: string | null = null
  let errorMessage: string | null = null

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parsed = parseSseFrames(buffer)
    buffer = parsed.rest
    for (const frame of parsed.frames) {
      opts.onFrame?.(frame)
      const rec = frame as { type?: string; result?: unknown; message?: unknown }
      if (rec.type === 'done' && typeof rec.result === 'string') result = rec.result
      if (rec.type === 'error') {
        errorMessage = typeof rec.message === 'string' ? rec.message : 'sidecar error'
      }
    }
  }

  if (errorMessage) throw new Error(errorMessage)
  if (result === null) throw new Error('Sidecar stream ended without a result')
  return result
}
