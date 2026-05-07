import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// SSE stream that pushes SkillRun status changes every 3 seconds.
// Clients subscribe and get JSON snapshots of recent runs.
export async function GET() {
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

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
        } catch {
          // client disconnected
        }
      }

      // Send initial snapshot
      const initial = await getRecentRuns()
      send({ type: 'snapshot', runs: initial })

      // Poll every 3 s
      const interval = setInterval(async () => {
        try {
          const runs = await getRecentRuns()
          send({ type: 'snapshot', runs })
        } catch {
          clearInterval(interval)
          try { controller.close() } catch { /* already closed */ }
        }
      }, 3000)

      // Cleanup when client disconnects
      return () => clearInterval(interval)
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

async function getRecentRuns() {
  return prisma.skillRun.findMany({
    orderBy: { queuedAt: 'desc' },
    take: 50,
    select: {
      id: true,
      skillName: true,
      status: true,
      queuedAt: true,
      startedAt: true,
      completedAt: true,
      durationMs: true,
      tokensUsed: true,
      costCents: true,
      error: true,
      skill: { select: { displayName: true } },
      agent: { select: { name: true, avatarEmoji: true } },
      client: { select: { name: true } },
    },
  })
}
