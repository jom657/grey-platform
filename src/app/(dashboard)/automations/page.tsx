import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { listAutomations } from '@/actions/automations'
import { AutomationsHub } from '@/components/automations/AutomationsHub'

export const dynamic = 'force-dynamic'

export default async function AutomationsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const automations = await listAutomations()
  return (
    <div className="mx-auto w-full max-w-[900px] p-4 sm:p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="text-[24px] font-bold tracking-tight">Automations</h1>
        <p className="text-sm text-muted-foreground">
          Background agents that surface work for the team to act on.
        </p>
      </div>
      <AutomationsHub automations={automations} />
    </div>
  )
}
