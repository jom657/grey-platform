import prisma from '@/lib/prisma'
import { composeClientUpdate } from '@/lib/agents/client-updates/composer'
import type { ToolDefinition } from './types'

export const draftClientUpdateTool: ToolDefinition = {
  name: 'draft_client_update',
  description:
    'Compose a project progress email for the client by analyzing all tasks (completed, ongoing, blocked) on the project this client is connected to. Use when the user asks to "send a client update", "weekly progress email", "summarize what we did", or similar. Returns a summary of what the draft contains; the user reviews + edits + sends from the project AI tab.',
  requiresConfirm: false,
  parameters: { type: 'object', properties: {} },
  handler: async (_args, ctx) => {
    const link = await prisma.clientProjectLink.findUnique({
      where: { clientId: ctx.clientId },
      select: { projectId: true, project: { select: { name: true } } },
    })
    if (!link) {
      return {
        summary:
          'This client is not connected to any project. Ask the user to connect one in Client Settings → Connected Project before drafting an update.',
      }
    }
    const draft = await composeClientUpdate({
      clientId: ctx.clientId,
      projectId: link.projectId,
      origin: ctx.origin,
      triggeredById: ctx.userId,
    })
    const completed = draft.taskBreakdown.filter((t) => t.category === 'completed').length
    const ongoing = draft.taskBreakdown.filter((t) => t.category === 'ongoing').length
    const issues = draft.taskBreakdown.filter((t) => t.category === 'issue').length
    return {
      summary: `Draft ready for ${link.project.name}:\n  Subject: ${draft.subject}\n  Tasks: ${completed} completed · ${ongoing} ongoing · ${issues} issues\n  ${draft.skillsUsed.length} pattern skill(s) applied\n\nThe draft is regenerated when the user opens the Send Client Update modal in the project AI tab. Tell the user to open that tab and click "Compose update" to review and send.`,
      data: {
        type: 'client_update_draft',
        projectId: link.projectId,
        projectName: link.project.name,
        subject: draft.subject,
        completedCount: completed,
        ongoingCount: ongoing,
        issueCount: issues,
        skillCount: draft.skillsUsed.length,
      },
    }
  },
}
