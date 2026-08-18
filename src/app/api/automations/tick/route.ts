import { NextResponse } from 'next/server'
import { tickAutomations } from '@/lib/automations/scheduler'

// External cron entrypoint for the automations scheduler. The in-process
// node-cron tick (src/lib/scheduler.ts) still runs, but relying on it alone is
// fragile on a PaaS web process (a restart in the wrong minute drops a run).
// Point an external scheduler (Railway Cron, cron-job.org, GitHub Actions) at
// this route every minute; it runs the same tickAutomations() and is idempotent
// — it only fires automations whose nextRunAt has passed.
//
// Auth: Bearer CRON_SECRET (enforced in production). GET + POST both accepted so
// any cron service works.
export const dynamic = 'force-dynamic'

async function handle(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (process.env.NODE_ENV === 'production') {
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }
  try {
    const result = await tickAutomations()
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[api/automations/tick] failed:', error)
    return NextResponse.json({ error: 'tick failed' }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle
