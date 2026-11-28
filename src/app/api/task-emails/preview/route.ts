import { NextRequest, NextResponse } from 'next/server'
import { render } from '@react-email/components'
import * as React from 'react'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/agents/auth'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import { renderMarkdownToHtml } from '@/lib/markdown'
import { houseBrandName } from '@/lib/platform/brand'

// Task emails only go to HOUSE clients, so the preview shows the house name.
const AGENCY_NAME = process.env.AGENCY_NAME ?? houseBrandName()
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'

const InputSchema = z.object({
  taskId: z.string(),
  subject: z.string(),
  bodyMarkdown: z.string(),
  inlineAttachmentIds: z.array(z.string()),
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

  const task = await prisma.task.findUnique({
    where: { id: parsed.data.taskId },
    include: {
      column: { include: { project: true } },
      attachments: true,
    },
  })
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })

  const projectId = task.column.project.id
  let ctx
  try {
    ctx = await requireProjectMembership(projectId)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Forbidden' },
      { status: 403 }
    )
  }

  const inlineSet = new Set(parsed.data.inlineAttachmentIds)
  const inlineAttachments = task.attachments
    .filter((a) => inlineSet.has(a.id))
    .map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
      url: a.url ?? '',
    }))

  const bodyHtml = renderMarkdownToHtml(parsed.data.bodyMarkdown)
  const html = await render(
    React.createElement(TaskEmailTemplate, {
      agencyName: AGENCY_NAME,
      agencyLogoUrl: AGENCY_LOGO_URL,
      agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
      clientName: ctx.client.name,
      subject: parsed.data.subject,
      bodyHtml,
      inlineAttachments,
    })
  )

  return NextResponse.json({ html })
}
