import { auth } from '@/lib/auth'
import { streamAgentTurn } from '@/lib/agents/agent-loop'
import prisma from '@/lib/prisma'
import type { UsageOrigin } from '@prisma/client'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return new Response('Unauthorized', { status: 401 })
  const userId = session.user.id as string

  let body: { conversationId: string; message: string; origin?: UsageOrigin }
  try {
    body = await req.json()
  } catch {
    return new Response('Invalid JSON', { status: 400 })
  }

  const { conversationId, message } = body
  if (!conversationId || !message?.trim()) {
    return new Response('conversationId and message are required', { status: 400 })
  }

  // Validate origin (defaults to AGENTS_TAB if absent / invalid)
  const origin: UsageOrigin =
    body.origin === 'PROJECT_TAB' || body.origin === 'AGENTS_TAB' ? body.origin : 'AGENTS_TAB'

  // Resolve auth: ADMIN/MANAGER can chat on any conversation. Project members
  // can only chat on conversations whose client is linked to a project they
  // belong to (or own).
  const [user, conversation] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
    prisma.agentConversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        clientId: true,
        client: {
          select: {
            projectLink: {
              select: {
                project: {
                  select: { ownerId: true, members: { select: { id: true } } },
                },
              },
            },
          },
        },
      },
    }),
  ])
  if (!conversation) return new Response('Conversation not found', { status: 404 })

  const role = user?.role ?? ''
  const isPrivileged = role === 'ADMIN' || role === 'MANAGER'
  const project = conversation.client?.projectLink?.project
  const isProjectMember =
    !!project && (project.ownerId === userId || project.members.some((m) => m.id === userId))

  if (!isPrivileged && !isProjectMember) {
    return new Response('Forbidden', { status: 403 })
  }

  // Members can only use PROJECT_TAB origin; admins/managers can use either.
  // If a non-privileged user tried to claim AGENTS_TAB, force PROJECT_TAB.
  const effectiveOrigin: UsageOrigin = isPrivileged ? origin : 'PROJECT_TAB'

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const ev of streamAgentTurn({
          conversationId,
          userMessage: message.trim(),
          origin: effectiveOrigin,
        })) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`))
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'error', error: errMsg })}\n\n`),
        )
      } finally {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
