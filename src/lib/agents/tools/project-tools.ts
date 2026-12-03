import prisma from '@/lib/prisma'
import { listDriveFolder } from '@/lib/google-drive'
import { Priority } from '@prisma/client'
import type { ToolDefinition, ToolContext } from './types'

const VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const

/**
 * Throws if the requested project is not the one connected to the current client.
 * Each client links to AT MOST ONE project, shared across all the client's agents.
 */
async function assertProjectLinked(ctx: ToolContext, projectId: string): Promise<void> {
  const link = await prisma.clientProjectLink.findUnique({
    where: { clientId: ctx.clientId },
    select: { projectId: true },
  })
  if (!link) {
    throw new Error(
      `This client is not connected to any project. Ask the user to open Client Settings → Connected Project.`,
    )
  }
  if (link.projectId !== projectId) {
    throw new Error(
      `Project ${projectId} is not the one connected to this client. The connected project is ${link.projectId}. Call listLinkedProjects to confirm.`,
    )
  }
}

// ─── listLinkedProjects ─────────────────────────────────────────────────────
export const listLinkedProjects: ToolDefinition = {
  name: 'listLinkedProjects',
  description:
    'Get the Project this client is connected to (each client links to at most ONE project, shared by all the client\'s agents). ALWAYS call this first before using any other project tool to discover the projectId. If null, tell the user to connect a project in Client Settings → Connected Project.',
  requiresConfirm: false,
  parameters: { type: 'object', properties: {} },
  handler: async (_args, ctx) => {
    const link = await prisma.clientProjectLink.findUnique({
      where: { clientId: ctx.clientId },
      include: {
        project: {
          select: {
            id: true, name: true, status: true, description: true,
            _count: { select: { tasks: true, subprojects: true } },
          },
        },
      },
    })
    if (!link) {
      return {
        summary:
          'No project is connected to this client yet. Ask the user to open Client Settings → Connected Project, then try again.',
        data: { project: null },
      }
    }
    const p = link.project
    return {
      summary: `Connected to project: "${p.name}" (id: ${p.id}) — status: ${p.status}, ${p._count.tasks} task(s), ${p._count.subprojects} board(s).`,
      data: { project: p },
    }
  },
}

// ─── listProjectSubprojects ─────────────────────────────────────────────────
export const listProjectSubprojects: ToolDefinition = {
  name: 'listProjectSubprojects',
  description: 'List all subprojects (boards) inside a connected project. Returns id, name, taskCount, columnCount.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: { projectId: { type: 'string', description: 'Project id (from listLinkedProjects)' } },
    required: ['projectId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    await assertProjectLinked(ctx, projectId)
    const subs = await prisma.subproject.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
      select: {
        id: true, name: true, description: true,
        _count: { select: { tasks: true, columns: true } },
      },
    })
    if (subs.length === 0) return { summary: 'No subprojects in this project.', data: { subprojects: [] } }
    const lines = subs.map((s) => `• ${s.name} (id: ${s.id}) — ${s._count.tasks} task(s), ${s._count.columns} column(s)`)
    return {
      summary: `Found ${subs.length} subproject(s):\n${lines.join('\n')}`,
      data: { subprojects: subs },
    }
  },
}

// ─── listProjectTasks ───────────────────────────────────────────────────────
export const listProjectTasks: ToolDefinition = {
  name: 'listProjectTasks',
  description: 'List tasks in a connected project, optionally filtered by subproject and column name. Auto-runs.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      subprojectId: { type: 'string', description: 'Optional subproject filter' },
      columnName: { type: 'string', description: 'Optional column name filter (e.g. "To Do", "In Progress", "Done")' },
      limit: { type: 'integer', description: 'Max tasks to return (default 25, max 100)' },
    },
    required: ['projectId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    await assertProjectLinked(ctx, projectId)
    const limit = Math.min(Math.max(Number(args.limit ?? 25), 1), 100)

    const where: Record<string, unknown> = { projectId }
    if (args.subprojectId) where.subprojectId = String(args.subprojectId)
    if (args.columnName) where.column = { name: { equals: String(args.columnName), mode: 'insensitive' } }

    const tasks = await prisma.task.findMany({
      where,
      take: limit,
      orderBy: [{ column: { position: 'asc' } }, { position: 'asc' }],
      select: {
        id: true, title: true, priority: true, dueDate: true,
        column: { select: { id: true, name: true } },
        subproject: { select: { id: true, name: true } },
        assignees: { select: { name: true } },
        _count: { select: { subtasks: true, comments: true } },
      },
    })
    if (tasks.length === 0) return { summary: 'No tasks match those filters.', data: { tasks: [] } }
    const lines = tasks.map((t) => {
      const due = t.dueDate ? ` (due ${t.dueDate.toISOString().slice(0, 10)})` : ''
      const assn = t.assignees.length ? ` → ${t.assignees.map((a) => a.name).join(', ')}` : ''
      return `• [${t.priority}] ${t.title}${due} — ${t.subproject.name}/${t.column.name}${assn} [${t._count.subtasks} sub, ${t._count.comments} comm] (id: ${t.id})`
    })
    return {
      summary: `Found ${tasks.length} task(s):\n${lines.join('\n')}`,
      data: { tasks },
    }
  },
}

// ─── getProjectTask ─────────────────────────────────────────────────────────
export const getProjectTask: ToolDefinition = {
  name: 'getProjectTask',
  description: 'Get full detail of one task — subtasks, comments, assignees, attachments. Auto-runs.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      taskId: { type: 'string' },
    },
    required: ['projectId', 'taskId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    const taskId = String(args.taskId)
    await assertProjectLinked(ctx, projectId)
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: {
        column: { select: { name: true } },
        subproject: { select: { name: true } },
        assignees: { select: { name: true, email: true } },
        creator: { select: { name: true } },
        subtasks: { orderBy: { position: 'asc' }, select: { id: true, title: true, completed: true } },
        comments: {
          orderBy: { createdAt: 'asc' },
          take: 20,
          select: { id: true, content: true, createdAt: true, author: { select: { name: true } } },
        },
        attachments: { select: { id: true, originalName: true, mimeType: true, size: true, storageType: true } },
      },
    })
    if (!task || task.projectId !== projectId) throw new Error('Task not found in this project')
    const summaryLines = [
      `Task: ${task.title}`,
      `Column: ${task.subproject.name} / ${task.column.name}`,
      `Priority: ${task.priority}${task.dueDate ? ' • Due ' + task.dueDate.toISOString().slice(0, 10) : ''}`,
      `Created by: ${task.creator.name}${task.assignees.length ? ' • Assigned: ' + task.assignees.map((a) => a.name).join(', ') : ''}`,
      task.description ? `\nDescription: ${task.description}` : '',
      task.subtasks.length ? `\nSubtasks (${task.subtasks.filter((s) => s.completed).length}/${task.subtasks.length} done):\n${task.subtasks.map((s) => `  ${s.completed ? '✓' : '☐'} ${s.title}`).join('\n')}` : '',
      task.comments.length ? `\nRecent comments (${task.comments.length}):\n${task.comments.slice(-5).map((c) => `  • ${c.author.name}: ${c.content.slice(0, 120)}`).join('\n')}` : '',
      task.attachments.length ? `\nAttachments: ${task.attachments.map((a) => a.originalName).join(', ')}` : '',
    ].filter(Boolean)
    return {
      summary: summaryLines.join('\n'),
      data: { task },
    }
  },
}

// ─── getProjectOverview ─────────────────────────────────────────────────────
export const getProjectOverview: ToolDefinition = {
  name: 'getProjectOverview',
  description: 'Get the project Client Details tab — website, contact info, keywords, competitors, credentials, links, checklist. Auto-runs.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: { projectId: { type: 'string' } },
    required: ['projectId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    await assertProjectLinked(ctx, projectId)
    const overview = await prisma.projectOverview.findFirst({
      where: { projectId },
      include: {
        credentials: { select: { section: true, label: true, url: true, username: true, notes: true } },
        checklist: { select: { title: true, completed: true } },
        links: { select: { url: true, title: true } },
      },
    })
    if (!overview) return { summary: 'No project overview set up for this project yet.', data: null }

    // Parse Client Details fields from sectionData.frontPage
    let frontPage: Record<string, string> = {}
    try {
      const sd = typeof overview.sectionData === 'string' ? JSON.parse(overview.sectionData) : (overview.sectionData as unknown as Record<string, unknown>)
      if (sd && typeof sd === 'object' && 'frontPage' in sd) {
        frontPage = (sd as Record<string, Record<string, string>>).frontPage ?? {}
      }
    } catch { /* sectionData not parseable */ }

    const clientInfoLines: string[] = []
    const labelMap: Record<string, string> = {
      clientName: 'Client Name', projectType: 'Project Type', website: 'Website',
      companyName: 'Company Name', businessAddress: 'Business Address', startDate: 'Start Date',
      businessEmail: 'Business Email', serviceArea: 'Service Area', businessPhone: 'Business Phone',
      services: 'Services', businessDescription: 'Business Description',
      clientPhotos: 'Client Photos', customReviewUrl: 'Custom Review URL',
      dashboardLink: 'Dashboard Reporting Link', gmbUrl: 'GMB URL',
      bingPlacesUrl: 'Bing Places URL', appleMapsUrl: 'Apple Maps URL',
      googleDriveUrl: 'Google Drive', topKeywords: 'Top Target Keywords',
      topCompetitors: 'Top Competitors', brandVoice: 'Brand Voice',
      clientNotes: 'Notes',
    }
    for (const [key, label] of Object.entries(labelMap)) {
      const val = frontPage[key]
      if (val && val.trim()) clientInfoLines.push(`${label}: ${val.trim()}`)
    }

    const clientInfoSummary = clientInfoLines.length
      ? `\n\nClient Details:\n${clientInfoLines.map((l) => `  • ${l}`).join('\n')}`
      : '\n\nClient Details: (no fields filled in yet)'

    const extraSummary = [
      overview.brandNotes ? `\nBrand Notes: ${overview.brandNotes}` : '',
      overview.onboardingNotes ? `\nOnboarding Notes: ${overview.onboardingNotes}` : '',
      overview.notes ? `\nNotes: ${overview.notes}` : '',
      overview.credentials.length ? `\nCredentials (${overview.credentials.length}): ${overview.credentials.map((c) => `${c.section} › ${c.label}`).join(', ')}` : '',
      overview.checklist.length ? `\nChecklist (${overview.checklist.length} items): ${overview.checklist.map((c) => `${c.completed ? '✓' : '○'} ${c.title}`).join(', ')}` : '',
      overview.links.length ? `\nLinks: ${overview.links.map((l) => `${l.title ?? l.url}`).join(', ')}` : '',
    ].filter(Boolean).join('')

    return {
      summary: `Project overview loaded.${clientInfoSummary}${extraSummary}`,
      data: { overview },
    }
  },
}

// ─── getProjectProgress ─────────────────────────────────────────────────────
export const getProjectProgress: ToolDefinition = {
  name: 'getProjectProgress',
  description: 'Get progress totals for a project — completed tasks/subtasks across all boards. Useful for client status updates.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: { projectId: { type: 'string' } },
    required: ['projectId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    await assertProjectLinked(ctx, projectId)
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { name: true } })
    if (!project) throw new Error('Project not found')

    const subprojects = await prisma.subproject.findMany({
      where: { projectId },
      select: {
        id: true, name: true,
        columns: {
          select: {
            name: true,
            isDone: true,
            tasks: { select: { id: true, subtasks: { select: { completed: true } } } },
          },
        },
      },
    })

    let totalTasks = 0, completedTasks = 0, totalSub = 0, doneSub = 0
    const stats = subprojects.map((sp) => {
      const cols = sp.columns.map((c) => ({ name: c.name, count: c.tasks.length, isDone: c.isDone, tasks: c.tasks }))
      const spTotal = cols.reduce((s, c) => s + c.count, 0)
      const spDone = cols.filter((c) => c.isDone).reduce((s, c) => s + c.count, 0)
      totalTasks += spTotal; completedTasks += spDone
      const subs = cols.flatMap((c) => c.tasks.flatMap((t) => t.subtasks))
      totalSub += subs.length; doneSub += subs.filter((s) => s.completed).length
      return { name: sp.name, total: spTotal, done: spDone, percent: spTotal ? Math.round((spDone / spTotal) * 100) : 0 }
    })

    const pct = totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0
    const lines = [
      `Project "${project.name}" — ${pct}% complete (${completedTasks}/${totalTasks} tasks${totalSub ? `, ${doneSub}/${totalSub} subtasks` : ''})`,
      ...stats.map((s) => `  • ${s.name}: ${s.percent}% (${s.done}/${s.total})`),
    ]
    return {
      summary: lines.join('\n'),
      data: { totalTasks, completedTasks, percent: pct, subprojects: stats },
    }
  },
}

// ─── searchProjectFiles ─────────────────────────────────────────────────────
export const searchProjectFiles: ToolDefinition = {
  name: 'searchProjectFiles',
  description: 'Search Google Drive files by name in the connected project\'s Drive folder. Auto-runs.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      query: { type: 'string', description: 'Filename search term' },
    },
    required: ['projectId', 'query'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    const query = String(args.query)
    await assertProjectLinked(ctx, projectId)
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { googleDriveFolderId: true } })
    if (!project?.googleDriveFolderId) return { summary: 'No Google Drive folder is configured for this project.', data: { files: [] } }
    const listing = await listDriveFolder(project.googleDriveFolderId, query)
    if (!listing.ok && listing.reason === 'not_visible') return { summary: listing.error, data: { files: [] } }
    if (!listing.ok) throw new Error('Google Drive search failed (server may not be configured)')
    const files = listing.files
    if (files.length === 0) return { summary: `No Drive files match "${query}".`, data: { files: [] } }
    const lines = files.map((f) => `• ${f.name} — ${f.webViewLink}`)
    return {
      summary: `Found ${files.length} Drive file(s):\n${lines.join('\n')}`,
      data: { files },
      sources: files.map((f) => ({ title: f.name, url: f.webViewLink })),
    }
  },
}

// ─── listProjectFiles ───────────────────────────────────────────────────────
export const listProjectFiles: ToolDefinition = {
  name: 'listProjectFiles',
  description: 'List ALL Google Drive files in the connected project\'s Drive folder. Use only if user asks for a full listing — otherwise prefer searchProjectFiles.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: { projectId: { type: 'string' } },
    required: ['projectId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    await assertProjectLinked(ctx, projectId)
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { googleDriveFolderId: true } })
    if (!project?.googleDriveFolderId) return { summary: 'No Google Drive folder is configured for this project.', data: { files: [] } }
    const listing = await listDriveFolder(project.googleDriveFolderId)
    if (!listing.ok && listing.reason === 'not_visible') return { summary: listing.error, data: { files: [] } }
    if (!listing.ok) throw new Error('Google Drive listing failed (server may not be configured)')
    const files = listing.files
    if (files.length === 0) return { summary: 'Drive folder is empty.', data: { files: [] } }
    const lines = files.slice(0, 50).map((f) => `• ${f.name} — ${f.webViewLink}`)
    return {
      summary: `${files.length} file(s) in Drive folder:\n${lines.join('\n')}${files.length > 50 ? `\n…and ${files.length - 50} more` : ''}`,
      data: { files },
      sources: files.slice(0, 20).map((f) => ({ title: f.name, url: f.webViewLink })),
    }
  },
}

// ─── createProjectTask ──────────────────────────────────────────────────────
export const createProjectTask: ToolDefinition = {
  name: 'createProjectTask',
  description:
    'Create a new task in a connected project. The user must approve before this runs. Always specify subprojectId — call listProjectSubprojects if unsure.',
  requiresConfirm: true,
  escalate: true,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      subprojectId: { type: 'string', description: 'Target subproject (board) id' },
      title: { type: 'string', description: 'Task title' },
      description: { type: 'string', description: 'Markdown description' },
      priority: { type: 'string', enum: VALID_PRIORITIES, description: 'Priority — default MEDIUM' },
      dueDate: { type: 'string', description: 'ISO date e.g. 2026-05-15' },
      columnName: { type: 'string', description: 'Target column name (defaults to first column)' },
    },
    required: ['projectId', 'subprojectId', 'title'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    const subprojectId = String(args.subprojectId)
    await assertProjectLinked(ctx, projectId)

    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true, name: true } })
    if (!project) throw new Error('Project not found')
    const sub = await prisma.subproject.findUnique({ where: { id: subprojectId }, select: { projectId: true, name: true } })
    if (!sub || sub.projectId !== projectId) throw new Error('Subproject not in this project')

    let columnId: string | null = null
    if (args.columnName) {
      const col = await prisma.column.findFirst({
        where: { subprojectId, name: { equals: String(args.columnName), mode: 'insensitive' } },
        select: { id: true },
      })
      if (!col) throw new Error(`Column "${args.columnName}" not found in ${sub.name}`)
      columnId = col.id
    } else {
      const col = await prisma.column.findFirst({ where: { subprojectId }, orderBy: { position: 'asc' }, select: { id: true } })
      if (!col) throw new Error('Subproject has no columns')
      columnId = col.id
    }

    const maxPos = await prisma.task.aggregate({ where: { columnId }, _max: { position: true } })
    const position = (maxPos._max.position ?? -1) + 1

    const task = await prisma.task.create({
      data: {
        title: String(args.title),
        description: args.description ? String(args.description) : null,
        priority: ((args.priority as Priority) ?? 'MEDIUM'),
        dueDate: args.dueDate ? new Date(String(args.dueDate)) : null,
        position, columnId, projectId, subprojectId,
        creatorId: ctx.userId || project.ownerId,
      },
      select: { id: true, title: true, column: { select: { name: true } } },
    })
    return {
      summary: `✓ Created task "${task.title}" in ${sub.name} / ${task.column.name} (id: ${task.id}).`,
      data: { task },
    }
  },
}

// ─── updateProjectTask ──────────────────────────────────────────────────────
export const updateProjectTask: ToolDefinition = {
  name: 'updateProjectTask',
  description: 'Update fields on an existing task — title, description, priority, dueDate, or move to another column. Approval required.',
  requiresConfirm: true,
  escalate: true,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      taskId: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      priority: { type: 'string', enum: VALID_PRIORITIES },
      dueDate: { type: 'string', description: 'ISO date or empty string to clear' },
      columnName: { type: 'string', description: 'Move to column by name' },
    },
    required: ['projectId', 'taskId'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    const taskId = String(args.taskId)
    await assertProjectLinked(ctx, projectId)

    const existing = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, subprojectId: true, title: true } })
    if (!existing || existing.projectId !== projectId) throw new Error('Task not found in this project')

    const data: Record<string, unknown> = {}
    if (args.title !== undefined) data.title = String(args.title)
    if (args.description !== undefined) data.description = String(args.description)
    if (args.priority !== undefined) data.priority = args.priority as Priority
    if (args.dueDate !== undefined) data.dueDate = args.dueDate ? new Date(String(args.dueDate)) : null
    if (args.columnName) {
      const col = await prisma.column.findFirst({
        where: { subprojectId: existing.subprojectId, name: { equals: String(args.columnName), mode: 'insensitive' } },
        select: { id: true },
      })
      if (!col) throw new Error(`Column "${args.columnName}" not found`)
      data.columnId = col.id
    }
    if (Object.keys(data).length === 0) throw new Error('updateProjectTask called with no fields to change')

    const updated = await prisma.task.update({
      where: { id: taskId },
      data,
      select: { id: true, title: true, column: { select: { name: true } }, priority: true, dueDate: true },
    })
    return {
      summary: `✓ Updated task "${updated.title}" — fields: ${Object.keys(data).join(', ')}. Now in column "${updated.column.name}".`,
      data: { task: updated, changedFields: Object.keys(data) },
    }
  },
}

// ─── addTaskComment ─────────────────────────────────────────────────────────
export const addTaskComment: ToolDefinition = {
  name: 'addTaskComment',
  description: 'Add a comment to a task on behalf of the user. Approval required so they can review the wording first.',
  requiresConfirm: true,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      taskId: { type: 'string' },
      content: { type: 'string', description: 'Markdown comment body' },
    },
    required: ['projectId', 'taskId', 'content'],
  },
  handler: async (args, ctx) => {
    const projectId = String(args.projectId)
    const taskId = String(args.taskId)
    const content = String(args.content).trim()
    if (!content) throw new Error('Comment is empty')
    await assertProjectLinked(ctx, projectId)
    if (!ctx.userId) throw new Error('No user in context — cannot author a comment')

    const existing = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, title: true } })
    if (!existing || existing.projectId !== projectId) throw new Error('Task not found in this project')

    const comment = await prisma.comment.create({
      data: { content, taskId, authorId: ctx.userId },
      select: { id: true, createdAt: true },
    })
    return {
      summary: `✓ Posted comment on "${existing.title}" (comment id: ${comment.id}).`,
      data: { comment },
    }
  },
}
