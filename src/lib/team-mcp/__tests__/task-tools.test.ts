/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { agency: { findUnique: async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null } },
}))
const AGENCIES: Record<string, { id: string; name: string; kind: string }> = {
  A: { id: 'A', name: 'Agency A', kind: 'WHITE_LABEL' },
  B: { id: 'B', name: 'Agency B', kind: 'WHITE_LABEL' },
}
const CLIENTS = [
  { id: 'cA1', agencyId: 'A' },
  { id: 'cA2', agencyId: 'A' },
  { id: 'cB1', agencyId: 'B' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async (args: { where: { id: string } }) => {
        const c = CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id)
        return c ? { id: c.id } : null
      },
    },
  }),
}))
const teamMayConnectReportingLogin = jest.fn()
jest.mock('@/lib/agency-workspace/team-access', () => ({ teamMayConnectReportingLogin: (...a: unknown[]) => teamMayConnectReportingLogin(...a) }))

const agencyHasTasks = jest.fn()
jest.mock('@/lib/agency-tasks/feature', () => ({ agencyHasTasks: (...a: unknown[]) => agencyHasTasks(...a) }))
const listAgencyTasks = jest.fn()
const createAgencyTask = jest.fn()
const createAgencyTasks = jest.fn()
const updateAgencyTask = jest.fn()
const moveAgencyTask = jest.fn()
const addAgencyTaskComment = jest.fn()
jest.mock('@/lib/agency-tasks/tasks', () => ({
  AgencyTaskInputError: class AgencyTaskInputError extends Error {},
  listAgencyTasks: (...a: unknown[]) => listAgencyTasks(...a),
  createAgencyTask: (...a: unknown[]) => createAgencyTask(...a),
  createAgencyTasks: (...a: unknown[]) => createAgencyTasks(...a),
  cleanBulkTasks: (items: { title: string }[]) => {
    const { AgencyTaskInputError: E } = jest.requireMock('@/lib/agency-tasks/tasks')
    items.forEach((t, i) => {
      if (!t.title.trim()) throw new E(`Task ${i + 1}: Give the task a title`)
    })
    return items.map((t) => ({ ...t, title: t.title.trim() }))
  },
  updateAgencyTask: (...a: unknown[]) => updateAgencyTask(...a),
  moveAgencyTask: (...a: unknown[]) => moveAgencyTask(...a),
  addAgencyTaskComment: (...a: unknown[]) => addAgencyTaskComment(...a),
}))
const loadClientProject = jest.fn()
const loadSubprojectBoard = jest.fn()
const assertProjectTask = jest.fn()
jest.mock('@/lib/agency-tasks/project', () => ({
  loadClientProject: (...a: unknown[]) => loadClientProject(...a),
  loadSubprojectBoard: (...a: unknown[]) => loadSubprojectBoard(...a),
  assertProjectTask: (...a: unknown[]) => assertProjectTask(...a),
}))

import { registerTeamTaskTools } from '../task-tools'
import { TEAM_ACTOR_REFUSAL, TEAM_AGENCY_REFUSAL, TEAM_CLIENT_REFUSAL, type TeamContext } from '../context'
import { logCategoryOf } from '../log-category'
import { AgencyTaskNotFound } from '@/lib/agency-tasks/board'
import { AgencyTaskInputError } from '@/lib/agency-tasks/tasks'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamTaskTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx)
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args), tools }
}
const text = (r: Result) => r.content[0].text.replace(/^Error: /, '')
const json = (r: Result) => JSON.parse(r.content[0].text)
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }

const COLS = [
  { id: 'col1', name: 'To Do', tasks: [] },
  { id: 'col2', name: 'In Progress', tasks: [{ id: 't1' }, { id: 't2' }] },
  { id: 'col3', name: 'Done', tasks: [] },
]
const SUBS = [
  { id: 'spSys', name: 'Client requests', position: 0, showOnReport: false, system: 'CLIENT_REQUESTS' },
  { id: 'sp1', name: 'Agency tasks', position: 1, showOnReport: true, system: null },
  { id: 'sp2', name: 'Website', position: 2, showOnReport: false, system: null },
]

beforeEach(() => {
  jest.resetAllMocks()
  teamMayConnectReportingLogin.mockResolvedValue(true)
  agencyHasTasks.mockResolvedValue(true)
  loadClientProject.mockResolvedValue({ projectId: 'p1', subprojects: SUBS })
  loadSubprojectBoard.mockResolvedValue({ projectId: 'p1', subprojectId: 'sp1', columns: COLS })
  createAgencyTask.mockResolvedValue({ id: 'new1' })
  createAgencyTasks.mockResolvedValue({ created: 2, skipped: 0 })
  updateAgencyTask.mockResolvedValue(undefined)
  moveAgencyTask.mockResolvedValue(undefined)
  addAgencyTaskComment.mockResolvedValue({ id: 'cm1' })
  assertProjectTask.mockResolvedValue({ clientAccountId: 'cA1', projectId: 'p1', subprojectId: 'sp1' })
  listAgencyTasks.mockResolvedValue([])
})

const WRITES = [
  ['create_task', { agencyId: 'A', clientId: 'cA1', title: 'T' }],
  ['create_tasks', { agencyId: 'A', clientIds: ['cA1'], tasks: [{ title: 'T' }] }],
  ['update_task', { agencyId: 'A', taskId: 't1', title: 'T' }],
  ['move_task', { agencyId: 'A', taskId: 't1', column: 'Done' }],
  ['comment_on_task', { agencyId: 'A', taskId: 't1', text: 'hi' }],
] as const
const noWrites = () => {
  expect(createAgencyTask).not.toHaveBeenCalled()
  expect(createAgencyTasks).not.toHaveBeenCalled()
  expect(updateAgencyTask).not.toHaveBeenCalled()
  expect(moveAgencyTask).not.toHaveBeenCalled()
  expect(addAgencyTaskComment).not.toHaveBeenCalled()
}

describe('scope and switches', () => {
  it('registers six tools', () => {
    expect([...setup(onlyA).tools.keys()].sort()).toEqual(['comment_on_task', 'create_task', 'create_tasks', 'list_tasks', 'move_task', 'update_task'])
  })

  it('create_task refuses agency B client under agency A and creates nothing', async () => {
    const r = await setup(onlyA).call('create_task', { agencyId: 'A', clientId: 'cB1', title: 'T' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(TEAM_CLIENT_REFUSAL)
    expect(agencyHasTasks).not.toHaveBeenCalled()
    noWrites()
  })

  it('refuses an agency the key does not cover before the feature or actor', async () => {
    for (const [name, args] of WRITES) {
      const r = await setup(onlyA).call(name, { ...args, agencyId: 'B' })
      expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    }
    expect(agencyHasTasks).not.toHaveBeenCalled()
    expect(teamMayConnectReportingLogin).not.toHaveBeenCalled()
    expect(text(await setup(onlyA).call('list_tasks', { agencyId: 'B' }))).toBe(TEAM_AGENCY_REFUSAL)
    expect(listAgencyTasks).not.toHaveBeenCalled()
  })

  it('a foreign task id gets the not-available text and nothing is written', async () => {
    assertProjectTask.mockRejectedValue(new AgencyTaskNotFound())
    moveAgencyTask.mockRejectedValue(new AgencyTaskNotFound())
    updateAgencyTask.mockRejectedValue(new AgencyTaskNotFound())
    addAgencyTaskComment.mockRejectedValue(new AgencyTaskNotFound())
    const c = setup(onlyA).call
    for (const [name, args] of WRITES.slice(2)) {
      const r = await c(name, args)
      expect(r.isError).toBe(true)
      expect(text(r)).toBe("That task isn't available.")
    }
    expect(loadSubprojectBoard).not.toHaveBeenCalled()
  })

  it('every tool says tasks are off, and writes nothing', async () => {
    agencyHasTasks.mockResolvedValue(false)
    const { call } = setup(onlyA)
    for (const [name, args] of WRITES) expect(text(await call(name, args))).toBe('Tasks are off for this agency.')
    expect(text(await call('list_tasks', { agencyId: 'A' }))).toBe('Tasks are off for this agency.')
    expect(teamMayConnectReportingLogin).not.toHaveBeenCalled()
    expect(listAgencyTasks).not.toHaveBeenCalled()
    noWrites()
  })

  it('a refused actor stops the four writes, list_tasks still works', async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false)
    const { call } = setup(onlyA)
    for (const [name, args] of WRITES) expect(text(await call(name, args))).toBe(TEAM_ACTOR_REFUSAL)
    noWrites()
    expect(assertProjectTask).not.toHaveBeenCalled()
    const r = await call('list_tasks', { agencyId: 'A' })
    expect(r.isError).toBeUndefined()
    expect(json(r)).toEqual({ tasks: [], total: 0 })
  })
})

describe('list_tasks', () => {
  const row = (i: number) => ({
    id: `t${i}`, title: `Task ${i}`, description: 'secret', priority: 'HIGH', dueDate: new Date('2026-12-20T00:00:00Z'),
    columnName: 'To Do', subprojectName: 'Agency tasks', clientName: 'Acme', clientAccountId: 'cA1', isDone: false, onReport: true, boardOnReport: true,
  })

  it('maps rows, passes filters and caps at 100', async () => {
    listAgencyTasks.mockResolvedValue(Array.from({ length: 130 }, (_, i) => row(i)))
    const r = await setup(onlyA).call('list_tasks', { agencyId: 'A', clientId: 'cA1', due: 'overdue', includeDone: true })
    expect(listAgencyTasks).toHaveBeenCalledWith('A', { clientAccountId: 'cA1', due: 'overdue', includeDone: true })
    const data = json(r)
    expect(data.total).toBe(130)
    expect(data.tasks).toHaveLength(100)
    expect(data.tasks[0]).toEqual({
      id: 't0', title: 'Task 0', client: 'Acme', clientId: 'cA1', board: 'Agency tasks', column: 'To Do',
      dueDate: '2026-12-20', priority: 'HIGH', isDone: false, onReport: true,
    })
  })

  it('onReport needs both the task flag and the board switch', async () => {
    listAgencyTasks.mockResolvedValue([
      { ...row(1), onReport: true, boardOnReport: true },
      { ...row(2), onReport: true, boardOnReport: false },
      { ...row(3), onReport: false, boardOnReport: true },
    ])
    const data = json(await setup(onlyA).call('list_tasks', { agencyId: 'A' }))
    expect(data.tasks.map((t: { onReport: boolean }) => t.onReport)).toEqual([true, false, false])
  })

  it('refuses a foreign client', async () => {
    const r = await setup(onlyA).call('list_tasks', { agencyId: 'A', clientId: 'cB1' })
    expect(text(r)).toBe(TEAM_CLIENT_REFUSAL)
    expect(listAgencyTasks).not.toHaveBeenCalled()
  })
})

describe('create_tasks', () => {
  const TASKS = [{ title: 'Blog 1', dueDate: '2027-01-15', priority: 'HIGH' }, { title: ' Report ', description: 'Monthly' }]
  const call = (args: Record<string, unknown> = {}) => setup(onlyA).call('create_tasks', { agencyId: 'A', clientIds: ['cA1', 'cA2'], tasks: TASKS, ...args })

  it('adds the list to every client on the first non-system board and column', async () => {
    const r = await call()
    const items = [{ title: 'Blog 1', description: undefined, priority: 'HIGH', dueDate: new Date('2027-01-15T00:00:00.000Z') }, { title: 'Report', description: 'Monthly', priority: undefined }]
    expect(createAgencyTasks).toHaveBeenCalledTimes(2)
    expect(createAgencyTasks).toHaveBeenCalledWith('A', 'cA1', 'col1', items, 'u1')
    expect(createAgencyTasks).toHaveBeenCalledWith('A', 'cA2', 'col1', items, 'u1')
    expect(json(r)).toMatchObject({ created: 4, skipped: 0, clientsDone: 2, clientsNotDone: 0 })
    expect(json(r).clients[0]).toEqual({ clientId: 'cA1', status: 'done', created: 2, skipped: 0, board: 'Agency tasks', column: 'To Do', onReport: true })
    expect(createAgencyTask).not.toHaveBeenCalled()
  })

  it("skips another agency's client and still does the rest", async () => {
    const r = await call({ clientIds: ['cB1', 'cA1', 'nope', 'cA1'] })
    expect(createAgencyTasks).toHaveBeenCalledTimes(1)
    expect(createAgencyTasks.mock.calls[0][1]).toBe('cA1')
    expect(json(r).clients).toEqual([
      { clientId: 'cB1', status: 'unavailable' },
      expect.objectContaining({ clientId: 'cA1', status: 'done' }),
      { clientId: 'nope', status: 'unavailable' },
    ])
    expect(json(r)).toMatchObject({ clientsDone: 1, clientsNotDone: 2 })
  })

  it('reports skipped duplicates from the helper', async () => {
    createAgencyTasks.mockResolvedValue({ created: 0, skipped: 2 })
    expect(json(await call({ clientIds: ['cA1'] }))).toMatchObject({ created: 0, skipped: 2 })
  })

  it('checks the whole list before touching a client', async () => {
    expect(text(await call({ tasks: [{ title: 'ok' }, { title: 'x', dueDate: '2027-02-30' }] }))).toBe('Dates must be YYYY-MM-DD.')
    expect(text(await call({ tasks: [{ title: 'ok' }, { title: '  ' }] }))).toBe('Task 2: Give the task a title')
    expect(loadClientProject).not.toHaveBeenCalled()
    noWrites()
  })

  it('refuses more than 1,000 tasks in one call', async () => {
    const r = await call({ clientIds: Array.from({ length: 21 }, (_, i) => `c${i}`), tasks: Array.from({ length: 50 }, (_, i) => ({ title: `T${i}` })) })
    expect(text(r)).toBe('That is more than 1,000 tasks in one call. Send fewer clients at a time.')
    noWrites()
  })

  it('a client without the named board or column is skipped with its names', async () => {
    const b = json(await call({ clientIds: ['cA1'], board: 'Nope' }))
    expect(b.clients).toEqual([{ clientId: 'cA1', status: 'no_board', boards: ['Client requests', 'Agency tasks', 'Website'] }])
    const c = json(await call({ clientIds: ['cA1'], column: 'Later' }))
    expect(c.clients).toEqual([{ clientId: 'cA1', status: 'no_column', columns: ['To Do', 'In Progress', 'Done'] }])
    noWrites()
  })

  it('one failing client does not stop the others, and its error text is not returned or logged', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    createAgencyTasks.mockRejectedValueOnce(new Error('secret task text')).mockResolvedValueOnce({ created: 2, skipped: 0 })
    const r = await call()
    expect(json(r).clients.map((c: { status: string }) => c.status)).toEqual(['failed', 'done'])
    expect(JSON.stringify(json(r)) + JSON.stringify(log.mock.calls)).not.toContain('secret task text')
    log.mockRestore()
  })

  it('refuses when tasks are off, before the actor', async () => {
    agencyHasTasks.mockResolvedValue(false)
    expect(text(await call())).toBe('Tasks are off for this agency.')
    expect(teamMayConnectReportingLogin).not.toHaveBeenCalled()
    noWrites()
  })
})

describe('create_task', () => {
  const call = (args: Record<string, unknown> = {}) => setup(onlyA).call('create_task', { agencyId: 'A', clientId: 'cA1', title: 'Hello', ...args })

  it('uses the first non-system board and its first column by default', async () => {
    const r = await call()
    expect(createAgencyTask).toHaveBeenCalledWith('A', 'cA1', 'col1', { title: 'Hello' }, 'u1')
    expect(loadSubprojectBoard).toHaveBeenCalledWith('A', 'sp1', 'cA1')
    expect(json(r)).toEqual({ id: 'new1', board: 'Agency tasks', column: 'To Do', onReport: true })
    expect(updateAgencyTask).not.toHaveBeenCalled()
  })

  it('falls back to the first board when all are system boards', async () => {
    loadClientProject.mockResolvedValue({ projectId: 'p1', subprojects: [SUBS[0]] })
    const r = await call()
    expect(loadSubprojectBoard).toHaveBeenCalledWith('A', 'spSys', 'cA1')
    expect(json(r).onReport).toBe(false)
  })

  it('matches board and column names in any case', async () => {
    const r = await call({ board: 'website', column: 'in progress' })
    expect(loadSubprojectBoard).toHaveBeenCalledWith('A', 'sp2', 'cA1')
    expect(createAgencyTask).toHaveBeenCalledWith('A', 'cA1', 'col2', { title: 'Hello' }, 'u1')
    expect(json(r)).toEqual({ id: 'new1', board: 'Website', column: 'In Progress', onReport: false })
  })

  it('lists columns for an unknown column and boards for an unknown board', async () => {
    const col = await call({ column: 'Later' })
    expect(text(col)).toBe('That board has no such column. Columns: To Do, In Progress, Done.')
    expect(logCategoryOf(col)).toBe('unknown_column')
    const board = await call({ board: 'Nope' })
    expect(text(board)).toBe('That client has no such board. Boards: Client requests, Agency tasks, Website.')
    expect(logCategoryOf(board)).toBe('unknown_board')
    expect(createAgencyTask).not.toHaveBeenCalled()
  })

  it('passes virtual:0 for a client with no project', async () => {
    loadClientProject.mockResolvedValue({ projectId: null, subprojects: [{ id: 'virtual', name: 'Agency tasks', position: 0, showOnReport: true, system: null }] })
    loadSubprojectBoard.mockResolvedValue({ projectId: null, subprojectId: null, columns: [{ id: 'virtual:0', name: 'To Do', tasks: [] }, { id: 'virtual:1', name: 'In Progress', tasks: [] }] })
    const r = await call()
    expect(createAgencyTask).toHaveBeenCalledWith('A', 'cA1', 'virtual:0', { title: 'Hello' }, 'u1')
    expect(json(r).column).toBe('To Do')
  })

  it('applies details with one update after the create', async () => {
    await call({ description: 'D', dueDate: '2026-12-31', priority: 'URGENT' })
    expect(updateAgencyTask).toHaveBeenCalledTimes(1)
    expect(updateAgencyTask).toHaveBeenCalledWith('A', 'new1', { description: 'D', dueDate: new Date('2026-12-31T00:00:00.000Z'), priority: 'URGENT' }, 'u1')
  })

  it('still returns the id with a note when the details update fails', async () => {
    updateAgencyTask.mockRejectedValue(new Error('boom'))
    const r = await call({ description: 'D' })
    expect(r.isError).toBeUndefined()
    expect(json(r)).toEqual({ id: 'new1', board: 'Agency tasks', column: 'To Do', onReport: true, note: 'The task was created, but its details could not be saved.' })
  })

  it('rejects impossible dates before creating', async () => {
    for (const d of ['2026-02-30', '12/31/2026', '2026-13-01']) {
      expect(text(await call({ dueDate: d }))).toBe('Dates must be YYYY-MM-DD.')
    }
    expect(createAgencyTask).not.toHaveBeenCalled()
  })

  it('returns an input error as written, with no log category', async () => {
    createAgencyTask.mockRejectedValue(new AgencyTaskInputError('Give the task a title'))
    const r = await call({ title: '  ' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('Give the task a title')
    expect(logCategoryOf(r)).toBeNull()
  })

  it('a missing board during create does not say the task is unavailable', async () => {
    loadSubprojectBoard.mockRejectedValue(new AgencyTaskNotFound())
    const r = await call()
    expect(r.isError).toBe(true)
    expect(text(r)).toBe("That client's task board isn't available. Try again.")
    createAgencyTask.mockRejectedValue(new AgencyTaskNotFound())
    loadSubprojectBoard.mockResolvedValue({ projectId: 'p1', subprojectId: 'sp1', columns: COLS })
    expect(text(await call())).toBe("That client's task board isn't available. Try again.")
  })

  it('comment_on_task describes the author as the key maker, not the platform team', () => {
    // descriptions are the second argument; checked through a capturing server
    const descs: string[] = []
    registerTeamTaskTools({ tool: (_n: string, d: string) => void descs.push(d) } as never, onlyA)
    const all = descs.join(' ').toLowerCase()
    expect(all).not.toContain('platform team')
    expect(descs.find((d) => d.includes('Adds a comment'))).toMatch(/name of the admin who made this key/)
  })
})

describe('update_task', () => {
  const call = (args: Record<string, unknown>) => setup(onlyA).call('update_task', { agencyId: 'A', taskId: 't1', ...args })

  it('passes only the given fields, null clearing description and due date', async () => {
    const r = await call({ description: null, dueDate: null, priority: 'LOW' })
    expect(updateAgencyTask).toHaveBeenCalledWith('A', 't1', { description: null, dueDate: null, priority: 'LOW' }, 'u1')
    expect(json(r)).toEqual({ id: 't1' })
  })

  it('parses a date as midnight UTC and rejects a bad one', async () => {
    await call({ dueDate: '2026-12-31' })
    expect(updateAgencyTask).toHaveBeenCalledWith('A', 't1', { dueDate: new Date('2026-12-31T00:00:00.000Z') }, 'u1')
    expect(text(await call({ dueDate: '2026-02-30' }))).toBe('Dates must be YYYY-MM-DD.')
  })

  it('returns an input error as it is', async () => {
    updateAgencyTask.mockRejectedValue(new AgencyTaskInputError('Titles can be at most 200 characters'))
    expect(text(await call({ title: 'x' }))).toBe('Titles can be at most 200 characters')
  })
})

describe('move_task', () => {
  const call = (column: string) => setup(onlyA).call('move_task', { agencyId: 'A', taskId: 't1', column })

  it('finds the column on the task board and appends to its end', async () => {
    const r = await call('IN PROGRESS')
    expect(assertProjectTask).toHaveBeenCalledWith('A', 't1')
    expect(loadSubprojectBoard).toHaveBeenCalledWith('A', 'sp1', 'cA1')
    expect(moveAgencyTask).toHaveBeenCalledWith('A', 't1', 'col2', 2, 'u1')
    expect(json(r)).toEqual({ id: 't1', column: 'In Progress' })
  })

  it('lists the columns for an unknown name', async () => {
    const r = await call('Later')
    expect(text(r)).toBe('That board has no such column. Columns: To Do, In Progress, Done.')
    expect(logCategoryOf(r)).toBe('unknown_column')
    expect(moveAgencyTask).not.toHaveBeenCalled()
  })
})

describe('comment_on_task', () => {
  it('adds the comment as the key actor', async () => {
    const r = await setup(onlyA).call('comment_on_task', { agencyId: 'A', taskId: 't1', text: 'hello' })
    expect(addAgencyTaskComment).toHaveBeenCalledWith('A', 't1', 'hello', 'u1')
    expect(json(r)).toEqual({ id: 'cm1' })
  })
})
