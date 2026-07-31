import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getAutomation } from '@/actions/automations'
import { AutomationDetailTabs } from '@/components/automations/AutomationDetailTabs'

export const dynamic = 'force-dynamic'

export default async function AutomationDetailPage({
  params,
}: {
  params: Promise<{ key: string }>
}) {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const { key } = await params
  const automation = await getAutomation(key)
  if (!automation) notFound()

  return (
    <div className="mx-auto w-full max-w-[900px] p-4 sm:p-6 lg:p-8 space-y-5">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight">{automation.name}</h1>
        {automation.description && (
          <p className="text-sm text-muted-foreground">{automation.description}</p>
        )}
      </div>
      <AutomationDetailTabs automation={automation} />
    </div>
  )
}
