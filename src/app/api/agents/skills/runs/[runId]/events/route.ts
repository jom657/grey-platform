import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { isRunId, subscribeRun, unsubscribeRun, type RunSink } from '@/lib/agents/skills/run-broadcaster'

export const dynamic = 'force-dynamic'

// SSE stream of live events for a single skill run. The CLAUDE_CODE executor
// branch relays sidecar frames here via broadcastRunEvent. In-memory broadcaster
// → relies on the worker + this route sharing one process (single Railway instance).
export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (!dbUser || !['ADMIN', 'MANAGER'].includes(dbUser.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { runId } = await ctx.params
  if (!isRunId(runId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const encoder = new TextEncoder()

  let sink: RunSink
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = { enqueue: (chunk) => controller.enqueue(chunk) }
      subscribeRun(runId, sink)
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'subscribed', runId })}\n\n`))
    },
    cancel() {
      if (sink) unsubscribeRun(runId, sink)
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
