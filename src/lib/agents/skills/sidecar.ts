import { fillTemplate } from '@/lib/agents/security/sandbox'
import { broadcastRunEvent } from './run-broadcaster'
import { buildClientContextFromBrain, type ContextProfile } from '@/lib/clients/brain-context'
import type { Prisma } from '@prisma/client'
import { addUsage, parseResultUsage, recordAiUsage, type RunUsage, type UsageContext } from '@/lib/ai-usage/usage'
import { sidecarPost, sidecarRefusal } from './sidecar-request'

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

/** Who a sidecar call is for (agency and client are both optional). */
export type SidecarUsage = NonNullable<Parameters<typeof runSidecarPrompt>[0]['usage']>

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
    usage: { clientAccountId: run.clientAccountId ?? undefined },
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
  /** Covers the POST and the whole stream read. Unset = unbounded. */
  timeoutMs?: number
  /** Who the call is for. `source` defaults to `skillName`. */
  usage?: Omit<UsageContext, 'source'> & { source?: string }
}): Promise<string> {
  const tally: { total: RunUsage | null } = { total: null }
  try {
    return await runSidecarPromptInner(opts, tally)
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    if (name === 'AbortError' || name === 'TimeoutError') throw new Error('Sidecar call timed out')
    throw err
  } finally {
    // After the stream ends or throws; recordAiUsage never throws, the catch is belt and braces.
    if (tally.total) {
      try {
        await recordAiUsage({ ...opts.usage, source: opts.usage?.source ?? opts.skillName }, tally.total)
      } catch {
        /* measuring a call never changes its outcome */
      }
    }
  }
}

async function runSidecarPromptInner(
  opts: Parameters<typeof runSidecarPrompt>[0],
  tally: { total: RunUsage | null },
): Promise<string> {
  // Signed, https-only request (sidecar-request.ts); throws when the sidecar isn't configured.
  const res = await sidecarPost(
    '/run',
    {
      runId: opts.runId,
      skillName: opts.skillName,
      prompt: opts.prompt,
      ...(opts.workspace ? { workspace: opts.workspace, projectId: opts.projectId } : {}),
    },
    new Date(),
    opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : undefined,
  )
  if (!res.ok || !res.body) {
    throw new Error(sidecarRefusal(res))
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
      const frameUsage = parseResultUsage(frame)
      if (frameUsage) tally.total = addUsage(tally.total, frameUsage)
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
