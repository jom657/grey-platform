import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { AgentsNav } from '@/components/agents/AgentsNav'

export default async function AgentsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  if (process.env.AGENTS_MODULE_ENABLED !== 'true') {
    redirect('/dashboard')
  }

  const session = await auth()
  if (!session?.user) redirect('/login')

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') {
    redirect('/dashboard')
  }

  return (
    <div className="flex flex-col h-full">
      <AgentsNav />
      <div className="flex-1 overflow-y-auto min-h-0">{children}</div>
    </div>
  )
}
