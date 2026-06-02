'use server'

import * as React from 'react'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/agents/auth'
import { sendEmail, type SendEmailAttachment } from '@/lib/email'
import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import type { Prisma } from '@prisma/client'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'
const AGENCY_REPLY_TO = process.env.AGENCY_REPLY_TO ?? undefined
const IDEMPOTENCY_WINDOW_MS = 30_000
const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024

export type AttachmentMode = 'inline' | 'file'
export interface AttachmentRef {
  attachmentId: string
  mode: AttachmentMode
}

export interface SendTaskEmailInput {
  taskId: string
  templateId: string
  subject: string
  bodyMarkdown: string
  ccEmails: string[]
  sendCopyToSender: boolean
  attachmentRefs: AttachmentRef[]
}

export interface SendTaskEmailResult {
  id: string
  idempotent: boolean
}

function resolveCcList(
  cc: string[],
  senderEmail: string,
  sendCopy: boolean,
): string[] {
  const trimmed = cc.map((c) => c.trim()).filter((c) => c.length > 0)
  if (!sendCopy) return trimmed
  const lower = trimmed.map((c) => c.toLowerCase())
  if (lower.includes(senderEmail.toLowerCase())) return trimmed
  return [...trimmed, senderEmail]
}

// Exported for unit testing only.
export const __testHooks = { resolveCcList }

async function fetchAttachmentBytes(url: string): Promise<Buffer | null> {
  try {
    const fullUrl = url.startsWith('http')
      ? url
      : `${process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? 'http://localhost:3000'}${url}`
    const res = await fetch(fullUrl)
    if (!res.ok) return null
    const ab = await res.arrayBuffer()
    return Buffer.from(ab)
  } catch {
    return null
  }
}

export async function sendTaskEmail(input: SendTaskEmailInput): Promise<SendTaskEmailResult> {
  // 1. Load task + project + auth.
  const task = await prisma.task.findUnique({
    where: { id: input.taskId },
    include: {
      column: { include: { project: true } },
      attachments: true,
    },
  })
  if (!task) throw new Error('Task not found')
  const projectId = task.column.project.id

  const ctx = await requireProjectMembership(projectId)
  const { client, userId } = ctx
  if (!client.contactEmail) {
    throw new Error('Client has no contact email — set it in client settings.')
  }

  // 2. Load template; reject if missing or disabled.
  const template = await prisma.emailTemplate.findUnique({ where: { id: input.templateId } })
  if (!template) throw new Error('Template no longer exists')
  if (!template.enabled) throw new Error('Template is disabled — pick another.')

  if (!input.subject.trim()) throw new Error('Subject is required.')
  if (!input.bodyMarkdown.trim()) throw new Error('Body is required.')

  // 3. Idempotency — look for a recent TASK_EMAIL ClientUpdate for this task.
  const recent = await prisma.clientUpdate.findFirst({
    where: {
      kind: 'TASK_EMAIL',
      projectId,
      status: 'SENT',
      taskLinks: { some: { taskId: input.taskId } },
    },
    orderBy: { sentAt: 'desc' },
  })
  if (
    recent &&
    recent.sentAt &&
    Date.now() - recent.sentAt.getTime() < IDEMPOTENCY_WINDOW_MS
  ) {
    return { id: recent.id, idempotent: true }
  }

  // 4. Resolve attachments.
  const refIds = input.attachmentRefs.map((r) => r.attachmentId)
  const attachments = refIds.length
    ? task.attachments.filter((a) => refIds.includes(a.id))
    : []
  const fileRefs = input.attachmentRefs.filter((r) => r.mode === 'file')
  const fileAttachments: SendEmailAttachment[] = []
  for (const ref of fileRefs) {
    const a = attachments.find((x) => x.id === ref.attachmentId)
    if (!a || !a.url) continue
    const bytes = await fetchAttachmentBytes(a.url)
    if (bytes) {
      fileAttachments.push({ filename: a.originalName, mimeType: a.mimeType, bytes })
    }
  }
  const totalFileSize = fileAttachments.reduce((s, a) => s + a.bytes.length, 0)
  if (totalFileSize > MAX_GMAIL_ATTACH_BYTES) {
    throw new Error(
      `Attached files exceed 25MB Gmail limit (${(totalFileSize / 1024 / 1024).toFixed(1)}MB)`,
    )
  }

  const inlineRefIds = new Set(
    input.attachmentRefs.filter((r) => r.mode === 'inline').map((r) => r.attachmentId),
  )
  const inlineAttachments = attachments
    .filter((a) => inlineRefIds.has(a.id))
    .map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
      url: a.url ?? '',
    }))

  // 5. CC list resolution.
  const sender = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  })
  const ccList = resolveCcList(input.ccEmails, sender?.email ?? '', input.sendCopyToSender)

  // 6. Render.
  const bodyHtml = renderMarkdownToHtml(input.bodyMarkdown)
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: client.name,
    subject: input.subject,
    bodyHtml,
    inlineAttachments,
  })
  const { render } = await import('@react-email/components')
  const finalHtml = await render(reactEl)
  const finalText = renderMarkdownToPlainText(input.bodyMarkdown)

  try {
    const sent = await sendEmail({
      to: client.contactEmail,
      cc: ccList.length ? ccList : undefined,
      subject: input.subject,
      react: reactEl,
      text: finalText,
      attachments: fileAttachments.length ? fileAttachments : undefined,
      replyTo: AGENCY_REPLY_TO,
      fromName: AGENCY_NAME,
    })
    if (!sent.success) throw new Error(sent.error ?? 'Unknown send error')

    const created = await prisma.clientUpdate.create({
      data: {
        clientId: client.id,
        projectId,
        triggeredById: userId,
        channel: 'EMAIL',
        kind: 'TASK_EMAIL',
        emailTemplateId: template.id,
        recipientEmail: client.contactEmail,
        ccEmails: ccList,
        subject: input.subject,
        bodyMarkdown: input.bodyMarkdown,
        bodyHtml: finalHtml,
        links: [] as unknown as Prisma.InputJsonValue,
        attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
        skillsUsed: [],
        scopeSince: null,
        status: 'SENT',
        sentAt: new Date(),
        taskLinks: {
          create: [
            {
              taskId: task.id,
              taskTitle: task.title,
              category: 'completed',
              columnName: task.column.name,
              subtasksDone: 0,
              subtasksTotal: 0,
              completedSubtaskTitles: [],
            },
          ],
        },
      },
    })

    await prisma.activityLog
      .create({
        data: {
          projectId,
          userId,
          type: 'TASK_EMAIL_SENT',
          metadata: JSON.stringify({
            clientUpdateId: created.id,
            taskId: task.id,
            templateId: template.id,
            recipientEmail: client.contactEmail,
          }),
        },
      })
      .catch((err: unknown) => {
        console.warn('[task-email] activity log write failed:', err)
      })

    revalidatePath(`/projects/${projectId}`)
    return { id: created.id, idempotent: false }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    await prisma.clientUpdate
      .create({
        data: {
          clientId: client.id,
          projectId,
          triggeredById: userId,
          channel: 'EMAIL',
          kind: 'TASK_EMAIL',
          emailTemplateId: template.id,
          recipientEmail: client.contactEmail,
          ccEmails: ccList,
          subject: input.subject,
          bodyMarkdown: input.bodyMarkdown,
          bodyHtml: '',
          links: [] as unknown as Prisma.InputJsonValue,
          attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
          skillsUsed: [],
          status: 'FAILED',
          errorMessage,
        },
      })
      .catch((logErr: unknown) => {
        console.error('[task-email] failure log write failed:', logErr)
      })
    throw new Error(errorMessage)
  }
}
