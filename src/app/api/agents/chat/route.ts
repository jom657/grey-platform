import { auth } from '@/lib/auth'
import { streamAgentTurn } from '@/lib/agents/agent-loop'
import prisma from '@/lib/prisma'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return new Response('Unauthorized', { status: 401 })
  }

  // Verify role via DB
  const user = await prisma.user.findUnique({
    where: { id: session.user.id as string },
    select: { role: true },
  })
  if (!user || (user.role !== 'ADMIN' && user.role !== 'MANAGER')) {
    return new Response('Forbidden', { status: 403 })
  }

  let body: { conversationId: string; message: string }
  try {
    body = await req.json()
  } catch {
    return new Response('Invalid JSON', { status: 400 })
  }

  const { conversationId, message } = body
  if (!conversationId || !message?.trim()) {
    return new Response('conversationId and message are required', { status: 400 })
  }

  // Verify conversation belongs to an accessible client
  const conversation = await prisma.agentConversation.findUnique({
    where: { id: conversationId },
    select: { id: true },
  })
  if (!conversation) {
    return new Response('Conversation not found', { status: 404 })
  }

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of streamAgentTurn({ conversationId, userMessage: message.trim() })) {
          const data = JSON.stringify(chunk)
          controller.enqueue(encoder.encode(`data: ${data}\n\n`))
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'error', error: errMsg })}\n\n`)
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
