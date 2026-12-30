import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { activeTeamRole } from '@/lib/team-role'
import { liveStreamResponse, sseData } from '@/lib/agents/skills/event-stream'
import { isRunId, subscribeRun, unsubscribeRun } from '@/lib/agents/skills/run-broadcaster'

export const dynamic = 'force-dynamic'

const maySee = async (userId: string) => {
  const role = await activeTeamRole(userId)
  return role === 'ADMIN' || role === 'MANAGER'
}

// SSE stream of live events for a single skill run. The CLAUDE_CODE executor
// branch relays sidecar frames here via broadcastRunEvent. In-memory broadcaster
// → relies on the worker + this route sharing one process (single Railway instance).
export async function GET(req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const userId = (await auth())?.user?.id
  if (!userId || !(await maySee(userId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { runId } = await ctx.params
  if (!isRunId(runId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return liveStreamResponse({
    first: sseData({ type: 'subscribed', runId }),
    listen: (sink) => {
      subscribeRun(runId, sink)
      return () => unsubscribeRun(runId, sink)
    },
    stillAllowed: () => maySee(userId),
    signal: req.signal,
  })
}
