import { z } from 'zod'
import { tenantDb } from '@/lib/tenant/db'
import { BRAIN_LISTS, BRAIN_SECTIONS } from '@/lib/clients/brain'
import { agencyHasTasks } from '@/lib/agency-tasks/feature'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { err, ok, type AgentToolServer } from './tool-kit'

const clientId = z.string().min(1).max(64)
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/

/** An agent output file name: letters, numbers, dots, dashes and underscores, no "..". Chat runs store files by the same rule. */
export function isAgentFileName(name: string): boolean {
  return FILE_NAME.test(name) && !name.includes('..')
}
const KINDS = ['blog_post', 'page', 'ad_copy', 'audit', 'plan', 'social', 'other'] as const
const NEVER = new Set(['credentials', 'legacy'])
const BRAIN_KEYS = new Set<string>([...BRAIN_SECTIONS.map((s) => s.key), ...BRAIN_LISTS.map((l) => l.key)])

function realDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

const deliverableInput = z.object({
  clientAccountId: clientId,
  kind: z.enum(KINDS, { message: `Kind must be one of: ${KINDS.join(', ')}.` }),
  title: z.string().trim().min(1, 'Title is required.').max(200, 'Title is over 200 characters.'),
  body: z.string().min(1, 'Body is required.').max(150_000, 'Body is over 150,000 characters.'),
  files: z
    .array(
      z.string().refine(isAgentFileName, {
        message: 'File names may use only letters, numbers, dots, dashes and underscores, and no "..".',
      }),
    )
    .max(20, 'No more than 20 files.')
    .optional(),
})

const brainInput = z.object({
  clientAccountId: clientId,
  section: z
    .string()
    .refine((s) => !NEVER.has(s), { message: "That Brain section can't be changed by an agent." })
    .refine((s) => BRAIN_KEYS.has(s), { message: 'Unknown Brain section.' }),
  mode: z.enum(['replace', 'append'], { message: "Mode must be 'replace' or 'append'." }),
  text: z.string().trim().min(1, 'Text is required.').max(8000, 'Text is over 8,000 characters.'),
  reason: z.string().trim().min(1, 'Reason is required.').max(500, 'Reason is over 500 characters.'),
})

const taskInput = z.object({
  clientAccountId: clientId,
  title: z.string().trim().min(1, 'Title is required.').max(200, 'Title is over 200 characters.'),
  description: z.string().max(4000, 'Description is over 4,000 characters.').optional(),
  dueDate: z.string().refine(realDate, { message: 'Due date must be a real date as YYYY-MM-DD.' }).optional(),
})

function firstError(e: z.ZodError): string {
  return e.issues[0]?.message || 'Invalid input.'
}

/** Propose-only tools: each saves a suggestion row; staff accept it later. Nothing live changes. */
export function registerAgentProposeTools(server: AgentToolServer, ctx: RunContext): void {
  const { token } = ctx
  const db = () => tenantDb(token.agencyId)

  server.tool(
    'propose_deliverable',
    "Saves finished work (a blog post, page, ad copy, audit, plan or social post) for staff to review. 'files' names files in the run's out folder. Nothing is published.",
    {
      clientAccountId: clientId,
      kind: z.string(),
      title: z.string(),
      body: z.string(),
      files: z.array(z.string()).optional(),
    },
    async (input) => {
      const scope = await assertClientInScope(ctx, String(input.clientAccountId))
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const p = deliverableInput.safeParse(input)
      if (!p.success) return err(firstError(p.error))
      const row = await db().agentDeliverable.create({
        data: {
          clientAccountId: scope.id,
          chatId: token.chatId,
          agentKey: token.agentKey,
          kind: p.data.kind.toUpperCase() as 'BLOG_POST',
          title: p.data.title,
          body: p.data.body,
          files: p.data.files ?? [],
        },
        select: { id: true },
      })
      return ok({ deliverableId: row.id })
    },
  )

  server.tool(
    'propose_brain_update',
    "Suggests a change to one section of a client's Brain. Staff accept or reject it; the Brain itself is not changed.",
    { clientAccountId: clientId, section: z.string(), mode: z.string(), text: z.string(), reason: z.string() },
    async (input) => {
      const scope = await assertClientInScope(ctx, String(input.clientAccountId))
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      const p = brainInput.safeParse(input)
      if (!p.success) return err(firstError(p.error))
      const row = await db().agentProposal.create({
        data: {
          clientAccountId: scope.id,
          chatId: token.chatId,
          agentKey: token.agentKey,
          kind: 'BRAIN_UPDATE',
          payload: { section: p.data.section, mode: p.data.mode, text: p.data.text, reason: p.data.reason },
        },
        select: { id: true },
      })
      return ok({ proposalId: row.id })
    },
  )

  server.tool(
    'propose_task',
    "Suggests a task for a client's task board. Staff accept or reject it; no task is created yet.",
    { clientAccountId: clientId, title: z.string(), description: z.string().optional(), dueDate: z.string().optional() },
    async (input) => {
      const scope = await assertClientInScope(ctx, String(input.clientAccountId))
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      if (!(await agencyHasTasks(token.agencyId))) return err('Tasks are off for this agency.')
      const p = taskInput.safeParse(input)
      if (!p.success) return err(firstError(p.error))
      const payload: Record<string, string> = { title: p.data.title }
      if (p.data.description) payload.description = p.data.description
      if (p.data.dueDate) payload.dueDate = p.data.dueDate
      const row = await db().agentProposal.create({
        data: { clientAccountId: scope.id, chatId: token.chatId, agentKey: token.agentKey, kind: 'TASK', payload },
        select: { id: true },
      })
      return ok({ proposalId: row.id })
    },
  )
}
