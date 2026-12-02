import { NextRequest, NextResponse } from 'next/server'
import { render } from '@react-email/components'
import * as React from 'react'
import { z } from 'zod'
import { renderMarkdownToHtml } from '@/lib/markdown'
import { ClientUpdateEmail } from '@/lib/email-templates/client-update/client-update'
import { requireProjectMembership } from '@/lib/agents/auth'
import prisma from '@/lib/prisma'
import { brandForContext, CLIENT_MAIL_ACCENT } from '@/lib/platform/agency-brand'

const InputSchema = z.object({
  projectId: z.string(),
  subject: z.string(),
  bodyMarkdown: z.string(),
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  inlineAttachmentIds: z.array(z.string()),
  taskBreakdown: z.array(
    z.object({
      taskId: z.string().nullable(),
      taskTitle: z.string(),
      category: z.enum(['completed', 'ongoing', 'issue']),
      columnName: z.string().nullable(),
      subtasksDone: z.number(),
      subtasksTotal: z.number(),
      completedSubtaskTitles: z.array(z.string()),
      statementHtml: z.string().optional(),
      issueLine: z.string().optional(),
    })
  ),
})

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = InputSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }

  let ctx
  try {
    ctx = await requireProjectMembership(parsed.data.projectId)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Forbidden' },
      { status: 403 }
    )
  }

  const attachments = parsed.data.inlineAttachmentIds.length
    ? await prisma.attachment.findMany({
        where: { id: { in: parsed.data.inlineAttachmentIds } },
        select: { id: true, originalName: true, mimeType: true, size: true, url: true },
      })
    : []

  const bodyHtml = renderMarkdownToHtml(parsed.data.bodyMarkdown)
  const completed = parsed.data.taskBreakdown.filter((t) => t.category === 'completed')
  const ongoing = parsed.data.taskBreakdown.filter((t) => t.category === 'ongoing')
  const issues = parsed.data.taskBreakdown.filter((t) => t.category === 'issue')

  // Previewed in the project's agency's brand, as it is sent (E2).
  const brand = await brandForContext({ projectId: parsed.data.projectId })
  const html = await render(
    React.createElement(ClientUpdateEmail, {
      agencyName: brand.name,
      agencyLogoUrl: brand.logoUrl,
      agencyPrimaryColor: CLIENT_MAIL_ACCENT,
      clientName: ctx.client.name,
      subject: parsed.data.subject,
      bodyHtml,
      completedEntries: completed.map((t) => ({
        taskTitle: t.taskTitle,
        statementHtml: t.statementHtml,
      })),
      ongoingEntries: ongoing.map((t) => ({
        taskTitle: t.taskTitle,
        subtasksDone: t.subtasksDone,
        subtasksTotal: t.subtasksTotal,
        completedSubtaskTitles: t.completedSubtaskTitles,
      })),
      issueEntries: issues.map((t) => ({ taskTitle: t.taskTitle, issueLine: t.issueLine })),
      links: parsed.data.links,
      inlineAttachments: attachments.map((a) => ({
        id: a.id,
        filename: a.originalName,
        mimeType: a.mimeType,
        size: a.size,
        url: a.url ?? '',
      })),
      reporterName: `Your ${brand.name} Team`,
    })
  )

  return NextResponse.json({ html })
}
