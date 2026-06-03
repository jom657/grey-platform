import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getTemplates } from '@/actions/templates'
import { listEmailTemplates } from '@/actions/email-templates'
import { TemplateList } from '@/components/template/template-list'
import { TemplatesTabs, type TabId } from '@/components/templates/TemplatesTabs'
import { EmailTemplatesList } from '@/components/templates/email/EmailTemplatesList'

interface PageProps {
  searchParams: Promise<{ tab?: string }>
}

export default async function TemplatesPage({ searchParams }: PageProps) {
  const session = await auth()
  if (!session?.user) redirect('/login')

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (currentUser?.role !== 'ADMIN' && currentUser?.role !== 'MANAGER') {
    redirect('/dashboard')
  }

  const sp = await searchParams
  const active: TabId = sp.tab === 'email' ? 'email' : 'project'

  const projectTemplates = active === 'project' ? await getTemplates() : []
  const emailTemplates =
    active === 'email' ? await listEmailTemplates({ onlyEnabled: false }) : []

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Templates</h1>
        <p className="text-muted-foreground">
          {active === 'project'
            ? 'Reusable project scaffolds — pre-defined cards, subtasks, and assignments.'
            : 'Reusable email templates members can send from any task card.'}
        </p>
      </div>

      <TemplatesTabs active={active} />

      {active === 'project' ? (
        <TemplateList templates={projectTemplates} />
      ) : (
        <EmailTemplatesList templates={emailTemplates} />
      )}
    </div>
  )
}
