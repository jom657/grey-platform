'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { substituteVariables, parseFirstNameFromEmail } from '@/lib/email-templates/substitute'
import { getPlatformBrand } from '@/lib/platform/brand'
import { brandForContext } from '@/lib/platform/agency-brand'

export interface EmailTemplateInput {
  name: string
  description?: string | null
  subject: string
  bodyMarkdown: string
  enabled?: boolean
}

export async function listEmailTemplates(
  opts: { onlyEnabled?: boolean } = { onlyEnabled: true },
) {
  // Any authenticated team member can read — members need this for the picker.
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  const onlyEnabled = opts.onlyEnabled ?? true
  return prisma.emailTemplate.findMany({
    where: onlyEnabled ? { enabled: true } : {},
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      description: true,
      subject: true,
      bodyMarkdown: true,
      enabled: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { name: true } },
      _count: { select: { sends: true } },
    },
  })
}

export async function getEmailTemplate(id: string) {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  return prisma.emailTemplate.findUnique({ where: { id } })
}

function validateInput(input: EmailTemplateInput): void {
  if (!input.name?.trim()) throw new Error('Name is required')
  if (!input.subject?.trim()) throw new Error('Subject is required')
  if (!input.bodyMarkdown?.trim()) throw new Error('Body is required')
  if (input.name.length > 120) throw new Error('Name is too long (max 120 chars)')
  if (input.subject.length > 250) throw new Error('Subject is too long (max 250 chars)')
}

export async function createEmailTemplate(input: EmailTemplateInput) {
  const { userId } = await requireAdminOrManager()
  validateInput(input)
  const row = await prisma.emailTemplate.create({
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      subject: input.subject.trim(),
      bodyMarkdown: input.bodyMarkdown,
      enabled: input.enabled ?? true,
      createdById: userId,
    },
  })
  revalidatePath('/templates')
  return row
}

export async function updateEmailTemplate(id: string, input: EmailTemplateInput) {
  await requireAdminOrManager()
  validateInput(input)
  const row = await prisma.emailTemplate.update({
    where: { id },
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      subject: input.subject.trim(),
      bodyMarkdown: input.bodyMarkdown,
      enabled: input.enabled,
    },
  })
  revalidatePath('/templates')
  revalidatePath(`/templates/email/${id}/edit`)
  return row
}

export async function deleteEmailTemplate(id: string) {
  await requireAdminOrManager()
  await prisma.emailTemplate.delete({ where: { id } })
  revalidatePath('/templates')
}

export async function toggleEmailTemplate(id: string, enabled: boolean) {
  await requireAdminOrManager()
  await prisma.emailTemplate.update({ where: { id }, data: { enabled } })
  revalidatePath('/templates')
}

// {{agency_name}} is the task's project's agency brand (E2). The synthetic
// preview has no project, so it shows the neutral platform name.
function buildSyntheticVars(): Record<string, string> {
  return {
    task_title: 'Sample task',
    task_description: 'A short description of what was done.',
    task_url: 'https://example.com/projects/sample/tasks/sample',
    client_name: 'Acme Co',
    client_first_name: 'Sam',
    agency_name: getPlatformBrand().name,
  }
}

export interface ResolvedTemplate {
  subject: string
  body: string
}

export async function resolveTaskEmailTemplateSynthetic(
  templateId: string,
): Promise<ResolvedTemplate> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  const tpl = await prisma.emailTemplate.findUnique({ where: { id: templateId } })
  if (!tpl) throw new Error('Template not found')
  const vars = buildSyntheticVars()
  return {
    subject: substituteVariables(tpl.subject, vars),
    body: substituteVariables(tpl.bodyMarkdown, vars),
  }
}

export async function resolveTaskEmailTemplate(
  taskId: string,
  templateId: string,
): Promise<ResolvedTemplate> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')

  const [task, tpl] = await Promise.all([
    prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        description: true,
        column: { select: { project: { select: { id: true } } } },
      },
    }),
    prisma.emailTemplate.findUnique({ where: { id: templateId } }),
  ])
  if (!task) throw new Error('Task not found')
  if (!tpl) throw new Error('Template not found')

  const projectId = task.column.project.id

  // Resolve client off the project's primary clientLink.
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { clientLinks: { include: { client: true } } },
  })
  const client = project?.clientLinks[0]?.client ?? null

  const vars: Record<string, string> = {
    task_title: task.title,
    task_description: task.description ?? '',
    task_url: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/projects/${projectId}?taskId=${task.id}`,
    client_name: client?.name ?? '',
    client_first_name: parseFirstNameFromEmail(client?.contactEmail ?? null),
    agency_name: (await brandForContext({ projectId })).name,
  }

  return {
    subject: substituteVariables(tpl.subject, vars),
    body: substituteVariables(tpl.bodyMarkdown, vars),
  }
}
