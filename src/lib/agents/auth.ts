import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'

export type AuthorizedSession = {
  userId: string
  role: string
}

// Despite the historical name, this gate now allows any internal team
// member (ADMIN / MANAGER / MEMBER) and only blocks CLIENT users. The
// admin-only surfaces (provider API keys, system defaults that mutate
// pricing) use requireAdmin() instead.
export async function requireAdminOrManager(): Promise<AuthorizedSession> {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  const role = user?.role ?? ''
  if (role !== 'ADMIN' && role !== 'MANAGER' && role !== 'MEMBER') {
    throw new Error('Forbidden: internal team role required')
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

async function loadProjectWithLinks(projectId: string) {
  return prisma.project.findUnique({
    where: { id: projectId },
    include: {
      members: { select: { id: true } },
      clientLinks: { include: { client: true } },
      clientAccount: { select: { status: true } },
    },
  })
}

type LoadedProject = NonNullable<Awaited<ReturnType<typeof loadProjectWithLinks>>>
type LoadedClient = LoadedProject['clientLinks'][number]['client']

export type ProjectInvocationContext = {
  userId: string
  projectId: string
  project: LoadedProject
  client: LoadedClient
  origin: 'PROJECT_TAB'
}

export async function requireProjectMembership(
  projectId: string
): Promise<ProjectInvocationContext> {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const userId = session.user.id

  const project = await loadProjectWithLinks(projectId)
  if (!project) throw new Error('Project not found')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  const role = user?.role ?? ''
  const isPrivileged = role === 'ADMIN' || role === 'MANAGER'
  const isMember =
    project.ownerId === userId || project.members.some((m) => m.id === userId)
  if (!isPrivileged && !isMember) {
    throw new Error('Forbidden: not a project member')
  }

  // Cancelled-client lockdown: pause all AI/agent work for cancelled clients.
  if (project.clientAccount?.status === 'ARCHIVED') {
    throw new Error('This client is cancelled — AI is paused')
  }

  if (project.clientLinks.length === 0) {
    throw new Error('No AI client linked to this project')
  }
  return {
    userId,
    projectId,
    project,
    client: project.clientLinks[0].client,
    origin: 'PROJECT_TAB',
  }
}
