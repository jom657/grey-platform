/**
 * @jest-environment node
 */
import { updateTemplateTask, applyTemplateToProject } from '../templates'

// Mock prisma — exercise the action's data-shaping logic, not the DB.
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    user: {
      findUnique: jest.fn(),
    },
    templateTask: {
      update: jest.fn(),
    },
    projectTemplate: {
      findUnique: jest.fn(),
    },
    project: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    column: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
    task: {
      aggregate: jest.fn(),
      create: jest.fn(),
    },
  },
}))

// `requireManager` inside templates.ts calls `auth()` and then prisma.user.findUnique.
// Stub both so it always resolves to a MANAGER user.
jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => ({ user: { id: 'u1' } })) }))

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

import prisma from '@/lib/prisma'

const userFindMock = prisma.user.findUnique as jest.Mock
const updateMock = prisma.templateTask.update as jest.Mock
const projectTemplateFindMock = prisma.projectTemplate.findUnique as jest.Mock
const projectFindMock = prisma.project.findUnique as jest.Mock
const projectUpdateMock = prisma.project.update as jest.Mock
const columnFindManyMock = prisma.column.findMany as jest.Mock
const columnCreateMock = prisma.column.create as jest.Mock
const taskAggregateMock = prisma.task.aggregate as jest.Mock
const taskCreateMock = prisma.task.create as jest.Mock

beforeEach(() => {
  ;[
    userFindMock,
    updateMock,
    projectTemplateFindMock,
    projectFindMock,
    projectUpdateMock,
    columnFindManyMock,
    columnCreateMock,
    taskAggregateMock,
    taskCreateMock,
  ].forEach((m) => m.mockReset())

  // requireManager() resolves to a MANAGER by default
  userFindMock.mockResolvedValue({ id: 'u1', role: 'MANAGER' })
})

describe('updateTemplateTask', () => {
  it('passes defaultEmailTemplateId through to prisma when provided', async () => {
    updateMock.mockResolvedValue({ id: 'tt1', templateId: 'tpl1' })

    await updateTemplateTask('tt1', { defaultEmailTemplateId: 'et1' })

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'tt1' },
      data: { defaultEmailTemplateId: 'et1' },
    })
  })

  it('passes null defaultEmailTemplateId to clear the assignment', async () => {
    updateMock.mockResolvedValue({ id: 'tt1', templateId: 'tpl1' })

    await updateTemplateTask('tt1', { defaultEmailTemplateId: null })

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'tt1' },
      data: { defaultEmailTemplateId: null },
    })
  })

  it('omits defaultEmailTemplateId from the update when not provided', async () => {
    updateMock.mockResolvedValue({ id: 'tt1', templateId: 'tpl1' })

    await updateTemplateTask('tt1', { title: 'new title' })

    expect(updateMock.mock.calls[0]![0].data).not.toHaveProperty('defaultEmailTemplateId')
    expect(updateMock.mock.calls[0]![0].data).toEqual({ title: 'new title' })
  })

  it('rejects non-manager callers', async () => {
    userFindMock.mockResolvedValue({ id: 'u1', role: 'MEMBER' })

    const result = await updateTemplateTask('tt1', { defaultEmailTemplateId: 'et1' })

    expect(result).toEqual({ error: 'Unauthorized' })
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe('applyTemplateToProject carry-over', () => {
  const baseTemplateTask = {
    id: 'tt1',
    title: 'Welcome Call',
    description: null,
    position: 0,
    priority: 'MEDIUM' as const,
    dueDays: null,
    columnId: 'tc1',
    assignees: [],
    departments: [],
    subtasks: [],
  }

  beforeEach(() => {
    // Default happy-path stubs for the surrounding orchestration
    projectFindMock.mockResolvedValue({
      id: 'proj1',
      ownerId: 'owner1',
      members: [],
    })
    columnFindManyMock.mockResolvedValue([])
    columnCreateMock.mockImplementation(({ data }: { data: { name: string; position: number; color: string; projectId: string; subprojectId: string } }) => ({
      id: `col-${data.name}`,
      ...data,
    }))
    taskAggregateMock.mockResolvedValue({ _max: { position: -1 } })
    taskCreateMock.mockResolvedValue({ id: 'task1' })
  })

  it('copies defaultEmailTemplateId from TemplateTask to the created Task', async () => {
    projectTemplateFindMock.mockResolvedValue({
      id: 'tpl1',
      columns: [{ id: 'tc1', name: 'To Do', position: 0, color: '#000' }],
      tasks: [{ ...baseTemplateTask, defaultEmailTemplateId: 'et-welcome' }],
    })

    const result = await applyTemplateToProject('tpl1', 'proj1', 'sp1')

    expect(result).toEqual({ success: true })
    expect(taskCreateMock).toHaveBeenCalledTimes(1)
    expect(taskCreateMock.mock.calls[0]![0].data.defaultEmailTemplateId).toBe('et-welcome')
  })

  it('copies null when the template task has no default email template', async () => {
    projectTemplateFindMock.mockResolvedValue({
      id: 'tpl1',
      columns: [{ id: 'tc1', name: 'To Do', position: 0, color: '#000' }],
      tasks: [{ ...baseTemplateTask, defaultEmailTemplateId: null }],
    })

    const result = await applyTemplateToProject('tpl1', 'proj1', 'sp1')

    expect(result).toEqual({ success: true })
    expect(taskCreateMock.mock.calls[0]![0].data.defaultEmailTemplateId).toBeNull()
  })
})
