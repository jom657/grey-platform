import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { activeTeamRole } from '@/lib/team-role'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const REFRESH_MS = 3000

const maySee = async (userId: string) => {
  const role = await activeTeamRole(userId)
  return role === 'ADMIN' || role === 'MANAGER'
}

// SSE stream that pushes SkillRun status changes every 3 seconds.
// Clients subscribe and get JSON snapshots of recent runs. The viewer is asked
// again before every snapshot; a no, or a check that fails, closes the stream.
export async function GET(req: Request) {
  const userId = (await auth())?.user?.id
  if (!userId || !(await maySee(userId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setTimeout> | undefined
  let left = false
  const stop = () => {
    left = true
    clearTimeout(timer)
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = async () => {
        const runs = await getRecentRuns()
        if (left) return
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'snapshot', runs })}\n\n`))
        timer = setTimeout(refresh, REFRESH_MS)
      }
      const refresh = async () => {
        try {
          if (await maySee(userId)) return await send()
        } catch (e) {
          console.error('[agent runs] list not refreshed, stream closed:', e)
        }
        end()
      }
      const end = () => {
        if (left) return
        stop()
        controller.close()
      }
      // Next.js never cancels a response whose reader was gone before it was sent.
      if (req.signal.aborted) return end()
      req.signal.addEventListener('abort', end, { once: true })
      try {
        await send()
      } catch (e) {
        stop() // the stream has failed, so there is nothing left to close
        throw e
      }
    },
    cancel() {
      stop()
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
