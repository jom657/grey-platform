import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getEmailTemplate } from '@/actions/email-templates'
import { EmailTemplateEditor } from '@/components/templates/email/EmailTemplateEditor'

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function EditEmailTemplatePage({ params }: PageProps) {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const { id } = await params
  const template = await getEmailTemplate(id)
  if (!template) notFound()

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Edit email template</h1>
        <p className="text-muted-foreground">{template.name}</p>
      </div>
      <EmailTemplateEditor
        mode="edit"
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          subject: template.subject,
          bodyMarkdown: template.bodyMarkdown,
          enabled: template.enabled,
        }}
      />
    </div>
  )
}
