import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { CompanyOnlyPage } from '@/components/shared/CompanyOnlyPage'
import { scopeIsWhiteLabel } from '@/lib/agencies/features'
import { getAgencyScope } from '@/lib/agencies/scope'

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
  // Internal team only — CLIENT users (and unknown roles) bounce.
  if (
    user?.role !== 'ADMIN' &&
    user?.role !== 'MANAGER' &&
    user?.role !== 'MEMBER'
  ) {
    redirect('/dashboard')
  }

  if (await scopeIsWhiteLabel(await getAgencyScope())) {
    return <CompanyOnlyPage />
  }

  return <div className="flex flex-col h-full">{children}</div>
}
