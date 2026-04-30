import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'

export type AuthorizedSession = {
  userId: string
  role: string
}

export async function requireAdminOrManager(): Promise<AuthorizedSession> {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  const role = user?.role ?? ''
  if (role !== 'ADMIN' && role !== 'MANAGER') {
    throw new Error('Forbidden: ADMIN or MANAGER role required')
  }
  return { userId: session.user.id, role }
}

export async function requireAdmin(): Promise<AuthorizedSession> {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  const role = user?.role ?? ''
  if (role !== 'ADMIN') {
    throw new Error('Forbidden: ADMIN role required')
  }
  return { userId: session.user.id, role }
}
