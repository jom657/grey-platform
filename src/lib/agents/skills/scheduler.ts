import prisma from '@/lib/prisma'
import { CronExpressionParser } from 'cron-parser'
import { executeSkill } from './executor'

// Compute the next firing time for a cron expression after `from`.
// Throws on invalid expressions; the caller should catch and fail
// validation instead of silently inserting a row that never fires.
export function computeNextRun(cronExpr: string, from: Date = new Date()): Date {
  const interval = CronExpressionParser.parse(cronExpr, { currentDate: from })
  return interval.next().toDate()
}

export function isValidCronExpr(cronExpr: string): boolean {
  try {
    CronExpressionParser.parse(cronExpr)
    return true
  } catch {
    return false
  }
}

// One scheduler tick: find all enabled scheduled skills whose nextRunAt has
// passed, run them, record outcome, advance nextRunAt. Designed to be
// idempotent — if a tick runs twice in the same minute, the second pass
// finds no due rows because nextRunAt advanced.
export async function tickScheduledSkills(): Promise<{ ran: number; failed: number }> {
  const now = new Date()
  const due = await prisma.scheduledSkill.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 50, // safety cap per tick
    include: {
      skill: { select: { id: true, name: true } },
      // Bridge to the canonical client so we can pause cancelled clients.
      client: { select: { clientAccount: { select: { status: true } } } },
    },
  })

  let ran = 0
  let failed = 0

  for (const sched of due) {
    try {
      // Cancelled-client lockdown: skip the run but keep the schedule marching
      // (advance nextRunAt) so it resumes automatically once reactivated.
      if (sched.client?.clientAccount?.status === 'ARCHIVED') {
        await prisma.scheduledSkill.update({
          where: { id: sched.id },
          data: { nextRunAt: computeNextRun(sched.cronExpr, new Date()) },
        })
        continue
      }
      const run = await prisma.skillRun.create({
        data: {
          clientId: sched.clientId,
          skillId: sched.skillId,
          skillName: sched.skill.name,
          input: (sched.input ?? {}) as import('@prisma/client').Prisma.InputJsonValue,
          status: 'QUEUED',
        },
      })
      // Scheduled (unattended) runs always use the admin-set System
      // Default LLM — never a per-skill or per-agent override. Keeps cost
      // and behavior controllable from one knob.
      const out = await executeSkill(run.id, { forceSystemDefault: true })

      const next = computeNextRun(sched.cronExpr, new Date())
      await prisma.scheduledSkill.update({
        where: { id: sched.id },
        data: {
          lastRunAt: now,
          lastRunOk: out.success,
          lastRunError: out.success ? null : (out.error ?? 'unknown error'),
          nextRunAt: next,
        },
      })
      if (out.success) ran += 1
      else failed += 1
    } catch (err) {
      // Catastrophic per-row failure — log, advance the schedule anyway so
      // a permanently broken row doesn't block siblings.
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[scheduler] tick failed for schedule ${sched.id}:`, msg)
      try {
        const next = computeNextRun(sched.cronExpr, new Date())
        await prisma.scheduledSkill.update({
          where: { id: sched.id },
          data: { lastRunAt: now, lastRunOk: false, lastRunError: msg, nextRunAt: next },
        })
      } catch {
        /* ignore */
      }
      failed += 1
    }
  }

  return { ran, failed }
}
