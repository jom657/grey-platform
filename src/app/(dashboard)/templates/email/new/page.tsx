import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { EmailTemplateEditor } from '@/components/templates/email/EmailTemplateEditor'

export default async function NewEmailTemplatePage() {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New email template</h1>
        <p className="text-muted-foreground">
          Author the subject + body with variable placeholders. Preview renders against synthetic
          data.
        </p>
      </div>
      <EmailTemplateEditor mode="create" />
    </div>
  )
}
