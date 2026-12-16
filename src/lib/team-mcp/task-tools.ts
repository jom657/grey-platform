// Team agent MCP task tools (Task 3): the agency task board for any agency. Everything goes through the
// agency-tasks helpers (tenantDb inside); order of checks is agency, client, the tasks switch, then the
// key's actor for writes, so a foreign id gets its refusal and nothing else.
import { z } from 'zod'
import { NO_SECRETS } from './descriptions'
import { err, ok, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { agencyHasTasks } from '@/lib/agency-tasks/feature'
import { AgencyTaskNotFound } from '@/lib/agency-tasks/board'
import { assertProjectTask, loadClientProject, loadSubprojectBoard } from '@/lib/agency-tasks/project'
import {
  addAgencyTaskComment,
  AgencyTaskInputError,
  createAgencyTask,
  listAgencyTasks,
  moveAgencyTask,
  updateAgencyTask,
} from '@/lib/agency-tasks/tasks'
import { assertAgency, assertClient, keyActor, type TeamContext } from './context'
import { withLogCategory } from './log-category'

const TASKS_OFF = 'Tasks are off for this agency.'
const TASK_REFUSAL = "That task isn't available."
const BOARD_REFUSAL = "That client's task board isn't available. Try again."
const BAD_DATE = 'Dates must be YYYY-MM-DD.'
const DETAILS_NOTE = 'The task was created, but its details could not be saved.'
const LIST_MAX = 100

const agencyId = z.string().describe('Agency id, from list_agencies')
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT'])
const dueDate = z.string().describe('Due date as YYYY-MM-DD')

/** `YYYY-MM-DD` that is a real calendar day, as midnight UTC; otherwise null. */
function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Tool-level failures from the helpers: shown as written, or the task refusal. */
function helperError(e: unknown, notFound: string = TASK_REFUSAL) {
  if (e instanceof AgencyTaskNotFound) return err(notFound)
  if (e instanceof AgencyTaskInputError) return err(e.message)
  throw e
}

type Agency = { id: string }

async function tasksOn(agency: Agency) {
  return (await agencyHasTasks(agency.id)) ? null : err(TASKS_OFF)
}

export function registerTeamTaskTools(server: AgentToolServer, ctx: TeamContext): void {
  server.tool(
    'list_tasks',
    "Lists open tasks on an agency's client boards, soonest due first (at most 100). Filter by client (clientId from list_clients) or due: overdue, week or none. includeDone adds tasks finished in the last 30 days. Each task shows its board and column, and onReport: whether it can show on the client's report.",
    {
      agencyId,
      clientId: z.string().optional().describe('Only this client, from list_clients'),
      due: z.enum(['overdue', 'week', 'none']).optional().describe('Only overdue tasks, tasks due within a week, or tasks with no due date'),
      includeDone: z.boolean().optional().describe('Also tasks finished in the last 30 days'),
    },
    async (args: { agencyId: string; clientId?: string; due?: 'overdue' | 'week' | 'none'; includeDone?: boolean }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      let clientAccountId: string | undefined
      if (args.clientId !== undefined) {
        const client = await assertClient(ctx, agency.id, args.clientId)
        if ('error' in client) return err(client.error)
        clientAccountId = client.id
      }
      const off = await tasksOn(agency)
      if (off) return off
      const rows = await listAgencyTasks(agency.id, {
        ...(clientAccountId ? { clientAccountId } : {}),
        ...(args.due ? { due: args.due } : {}),
        ...(args.includeDone ? { includeDone: true } : {}),
      })
      return ok({
        tasks: rows.slice(0, LIST_MAX).map((r) => ({
          id: r.id,
          title: r.title,
          client: r.clientName,
          clientId: r.clientAccountId,
          board: r.subprojectName,
          column: r.columnName,
          dueDate: r.dueDate ? r.dueDate.toISOString().slice(0, 10) : null,
          priority: r.priority,
          isDone: r.isDone,
          onReport: r.onReport && r.boardOnReport,
        })),
        total: rows.length,
      })
    },
  )

  server.tool(
    'create_task',
    "Creates a task on a client's board (the client's first non-system board and its first column unless board and column names are given). Titles can show on the client's report, so write them for the client to read. Leave internal remarks out; the agency can read tasks and comments. Nothing is emailed.",
    {
      agencyId,
      clientId: z.string().describe('Client id, from list_clients'),
      title: z.string().max(200).describe('Task title, written for the client to read'),
      description: z.string().max(5000).optional().describe('Details of the task; the agency can read them'),
      dueDate: dueDate.optional(),
      priority: priority.optional().describe('How urgent the task is'),
      column: z.string().optional().describe('Column name, e.g. In Progress'),
      board: z.string().optional().describe('Board name; the error lists the names'),
    },
    async (args: {
      agencyId: string
      clientId: string
      title: string
      description?: string
      dueDate?: string
      priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
      column?: string
      board?: string
    }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const client = await assertClient(ctx, agency.id, args.clientId)
      if ('error' in client) return err(client.error)
      const off = await tasksOn(agency)
      if (off) return off
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      const due = args.dueDate === undefined ? undefined : parseDay(args.dueDate)
      if (due === null) return err(BAD_DATE)
      try {
        const project = await loadClientProject(agency.id, client.id)
        const boards = project.subprojects
        const sub = args.board
          ? boards.find((b) => sameName(b.name, args.board as string))
          : (boards.find((b) => b.system === null) ?? boards[0])
        if (!sub) {
          return withLogCategory(err(`That client has no such board. Boards: ${boards.map((b) => b.name).join(', ')}.`), 'unknown_board')
        }
        const board = await loadSubprojectBoard(agency.id, sub.id, client.id)
        const col = args.column ? board.columns.find((c) => sameName(c.name, args.column as string)) : board.columns[0]
        if (!col) {
          return withLogCategory(err(`That board has no such column. Columns: ${board.columns.map((c) => c.name).join(', ')}.`), 'unknown_column')
        }
        const created = await createAgencyTask(agency.id, client.id, col.id, { title: args.title }, actor.userId)
        const result: Record<string, unknown> = { id: created.id, board: sub.name, column: col.name, onReport: sub.showOnReport }
        const details = {
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(due !== undefined ? { dueDate: due } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
        }
        if (Object.keys(details).length > 0) {
          try {
            await updateAgencyTask(agency.id, created.id, details, actor.userId)
          } catch {
            result.note = DETAILS_NOTE
          }
        }
        return ok(result)
      } catch (e) {
        return helperError(e, BOARD_REFUSAL)
      }
    },
  )

  server.tool(
    'update_task',
    "Changes a task's title, description, due date or priority. Pass only what changes; null clears the description or the due date. The title can show on the client's report.",
    {
      agencyId,
      taskId: z.string().describe('Task id, from list_tasks'),
      title: z.string().max(200).optional().describe('New title, written for the client to read'),
      description: z.string().max(5000).nullable().optional().describe('New details; null clears them'),
      dueDate: dueDate.nullable().optional().describe('Due date as YYYY-MM-DD; null clears it'),
      priority: priority.optional().describe('How urgent the task is'),
    },
    async (args: {
      agencyId: string
      taskId: string
      title?: string
      description?: string | null
      dueDate?: string | null
      priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
    }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const off = await tasksOn(agency)
      if (off) return off
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      let due: Date | null | undefined
      if (args.dueDate === null) due = null
      else if (args.dueDate !== undefined) {
        const parsed = parseDay(args.dueDate)
        if (!parsed) return err(BAD_DATE)
        due = parsed
      }
      try {
        await updateAgencyTask(
          agency.id,
          args.taskId,
          {
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.description !== undefined ? { description: args.description } : {}),
            ...(due !== undefined ? { dueDate: due } : {}),
            ...(args.priority !== undefined ? { priority: args.priority } : {}),
          },
          actor.userId,
        )
        return ok({ id: args.taskId })
      } catch (e) {
        return helperError(e)
      }
    },
  )

  server.tool(
    'move_task',
    "Moves a task to another column of the same board, by column name (any case), at the end of that column. Moving to a Done column completes it.",
    {
      agencyId,
      taskId: z.string().describe('Task id, from list_tasks'),
      column: z.string().describe('Column name on the task\'s board, e.g. Done'),
    },
    async (args: { agencyId: string; taskId: string; column: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const off = await tasksOn(agency)
      if (off) return off
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      try {
        const place = await assertProjectTask(agency.id, args.taskId)
        const board = await loadSubprojectBoard(agency.id, place.subprojectId, place.clientAccountId)
        const col = board.columns.find((c) => sameName(c.name, args.column))
        if (!col) {
          return withLogCategory(err(`That board has no such column. Columns: ${board.columns.map((c) => c.name).join(', ')}.`), 'unknown_column')
        }
        await moveAgencyTask(agency.id, args.taskId, col.id, col.tasks.length, actor.userId)
        return ok({ id: args.taskId, column: col.name })
      } catch (e) {
        return helperError(e)
      }
    },
  )

  server.tool(
    'comment_on_task',
    "Adds a comment to a task. It is shown under the name of the admin who made this key, and the agency can read comments on its clients' tasks, so write nothing internal. Name the sender in the text only when asked. Nobody is emailed. " + NO_SECRETS,
    {
      agencyId,
      taskId: z.string().describe('Task id, from list_tasks'),
      text: z.string().max(5000).describe('The comment; the agency can read it'),
    },
    async (args: { agencyId: string; taskId: string; text: string }) => {
      const agency = await assertAgency(ctx, args.agencyId)
      if ('error' in agency) return err(agency.error)
      const off = await tasksOn(agency)
      if (off) return off
      const actor = await keyActor(ctx)
      if ('error' in actor) return err(actor.error)
      try {
        const row = await addAgencyTaskComment(agency.id, args.taskId, args.text, actor.userId)
        return ok({ id: row.id })
      } catch (e) {
        return helperError(e)
      }
    },
  )
}
