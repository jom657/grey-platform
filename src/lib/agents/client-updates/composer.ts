import prisma from '@/lib/prisma'
import { categorizeColumns } from './column-categorizer'
import { selectPatternsForTasks } from './pattern-selector'
import { executePatterns } from './pattern-executor'
import { runFinalAssembly } from './final-assembly'
import { getOrCreateGenericPatternSkill } from './generic-skill'
import type { ComposeInput, DraftPayload, TaskBreakdownEntry, TaskCategory } from './types'
import { getAgencyForProject } from '@/lib/agencies/agency'
import { brandForAgency, houseBrandName } from '@/lib/platform/brand'

// The agency the update is signed by: the house name (AGENCY_NAME override kept)
// for HOUSE clients, else the project's agency brand.
async function agencyNameForProject(projectId: string): Promise<string> {
  const agency = await getAgencyForProject(projectId)
  if (agency.kind === 'HOUSE') return process.env.AGENCY_NAME ?? houseBrandName()
  return brandForAgency({ brandName: agency.brandName, logoUrl: null }).name
}

export async function composeClientUpdate(input: ComposeInput): Promise<DraftPayload> {
  // 1. Load context
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      columns: true,
      tasks: {
        include: {
          subtasks: true,
          attachments: true,
          comments: { take: 5, orderBy: { createdAt: 'desc' } },
        },
      },
    },
  })
  const client = await prisma.client.findUniqueOrThrow({ where: { id: input.clientId } })
  const triggeredBy = await prisma.user.findUnique({
    where: { id: input.triggeredById },
    select: { name: true },
  })

  // Determine `since` default: most recent SENT update for this project.
  let since: Date | null | undefined = input.scope?.since
  if (since === undefined) {
    const last = await prisma.clientUpdate.findFirst({
      where: { projectId: input.projectId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    })
    since = last?.sentAt ?? null
  }

  // 2. Categorize columns (one Haiku call, batched across all unique column names)
  const columnNames = Array.from(new Set(project.columns.map((c) => c.name)))
  const colCategoryMap = await categorizeColumns(columnNames)

  // 3. Build the per-task breakdown (column inheritance + since cutoff for completed)
  const taskBreakdown: TaskBreakdownEntry[] = project.tasks.map((task) => {
    const col = project.columns.find((c) => c.id === task.columnId)
    const colName = col?.name ?? '(unknown)'
    let category: TaskCategory = colCategoryMap[colName] ?? 'skip'
    if (category === 'completed' && since && task.updatedAt < since) {
      // Older than the previous send → don't re-report.
      category = 'skip'
    }
    const completedSubtasks = task.subtasks.filter((s) => s.completed)
    return {
      taskId: task.id,
      taskTitle: task.title,
      category,
      columnName: colName,
      subtasksDone: completedSubtasks.length,
      subtasksTotal: task.subtasks.length,
      completedSubtaskTitles: completedSubtasks.map((s) => s.title),
    }
  })

  // 4. Pattern selection: only on completed tasks
  const completedEntries = taskBreakdown.filter((t) => t.category === 'completed')
  const taskInputsForSelector = completedEntries.map((t) => {
    const full = project.tasks.find((p) => p.id === t.taskId)!
    return { id: t.taskId, title: t.taskTitle, description: full.description }
  })
  const taskSkillMap = await selectPatternsForTasks(taskInputsForSelector)

  // Ensure every completed task has at least one skill to run. Tasks that
  // didn't match any specialized client-update-* skill get the generic
  // fallback explainer so the email always has a real per-task description
  // (not just titles).
  const genericSkillId = await getOrCreateGenericPatternSkill()
  for (const t of completedEntries) {
    if (!taskSkillMap[t.taskId] || taskSkillMap[t.taskId].length === 0) {
      taskSkillMap[t.taskId] = [genericSkillId]
    }
  }

  // 5. Pattern execution (parallel SkillRun creation + executeSkill calls)
  const taskInputs: Record<string, Record<string, unknown>> = {}
  for (const t of completedEntries) {
    const full = project.tasks.find((p) => p.id === t.taskId)!
    taskInputs[t.taskId] = {
      task_title: t.taskTitle,
      task_description: full.description ?? '',
      completed_subtasks: t.completedSubtaskTitles.join(', '),
      client_name: client.name,
      tone_of_voice: client.toneOfVoice ?? '',
    }
  }
  const execResult = await executePatterns({
    clientId: input.clientId,
    origin: input.origin,
    taskSkillMap,
    taskInputs,
  })

  // 6. Final assembly
  const reportableTaskIds = new Set(
    taskBreakdown
      .filter((t) => t.category === 'completed' || t.category === 'ongoing')
      .map((t) => t.taskId)
  )
  const candidateAttachmentIds = Array.from(
    new Set(
      project.tasks
        .filter((t) => reportableTaskIds.has(t.id))
        .flatMap((t) => t.attachments.map((a) => a.id))
    )
  )

  const successfulStatements = execResult.statements.filter(
    (s): s is { taskId: string; skillId: string; text: string } => s.text != null
  )

  const assembled = await runFinalAssembly({
    clientName: client.name,
    toneOfVoice: client.toneOfVoice,
    targetAudience: client.targetAudience,
    agencyName: await agencyNameForProject(input.projectId),
    triggeredByName: triggeredBy?.name ?? null,
    taskBreakdown,
    patternStatements: successfulStatements,
    candidateAttachmentIds,
    candidateLinks: [],
  })

  const skillsUsed = Array.from(new Set(successfulStatements.map((s) => s.skillId)))
  const validatedAttachmentIds = assembled.suggestedAttachmentIds.filter((id) =>
    candidateAttachmentIds.includes(id)
  )

  return {
    subject: assembled.subject,
    bodyMarkdown: assembled.bodyMarkdown,
    links: assembled.links,
    suggestedAttachmentIds: validatedAttachmentIds,
    taskBreakdown,
    skillsUsed,
  }
}
