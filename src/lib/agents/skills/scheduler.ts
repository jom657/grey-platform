import prisma from '@/lib/prisma'
import { CronExpressionParser } from 'cron-parser'
import { executeSkill } from './executor'
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'
import type { Prisma } from '@prisma/client'

const FANOUT_CONCURRENCY = 3

type DueSchedule = Prisma.ScheduledSkillGetPayload<{
  include: { skill: { select: { id: true; name: true } } }
}>

// Expand an ALL_ACTIVE_CLIENTS schedule into one SkillRun per active client
// (with non-empty aiContext), run them with bounded concurrency, then post one
// digest from the runs' summaries. Claims the row (advances nextRunAt) BEFORE
// the batch so the next per-minute tick cannot double-fire a long batch.
export async function runFanOutSchedule(
  sched: DueSchedule,
  now: Date,
): Promise<{ ran: number; failed: number }> {
  // Claim first — advance nextRunAt so the next tick sees no due row.
  await prisma.scheduledSkill.update({
    where: { id: sched.id },
    data: { nextRunAt: computeNextRun(sched.cronExpr, now), lastRunAt: now },
  })

  const clients = await prisma.clientAccount.findMany({
    where: {
      status: 'ACTIVE',
      aiContext: { not: null },
      NOT: { aiContext: '' },
    },
    select: { id: true, businessName: true },
  })

  const baseInput = (sched.input ?? {}) as Record<string, unknown>
  const summaries: string[] = []
  let ran = 0
  let failed = 0

  for (let i = 0; i < clients.length; i += FANOUT_CONCURRENCY) {
    const batch = clients.slice(i, i + FANOUT_CONCURRENCY)
    const results = await Promise.all(
      batch.map(async (c) => {
        try {
          const run = await prisma.skillRun.create({
            data: {
              clientAccountId: c.id,
              skillId: sched.skillId,
              skillName: sched.skill.name,
              input: {
                ...baseInput,
                clientAccountId: c.id,
                clientName: c.businessName,
              } as Prisma.InputJsonValue,
              status: 'QUEUED',
            },
          })
          const out = await executeSkill(run.id, { forceSystemDefault: true })
          const summary =
            typeof out.result === 'string'
              ? out.result
              : out.success
                ? 'done'
                : (out.error ?? 'failed')
          return { name: c.businessName, ok: out.success, summary }
        } catch (e) {
          return {
            name: c.businessName,
            ok: false,
            summary: e instanceof Error ? e.message : String(e),
          }
        }
      }),
    )
    for (const r of results) {
      if (r.ok) ran += 1
      else failed += 1
      summaries.push(`**${r.name}** — ${r.summary}`)
    }
  }

  await prisma.scheduledSkill.update({
    where: { id: sched.id },
    data: {
      lastRunOk: failed === 0,
      lastRunError: failed === 0 ? null : `${failed} client run(s) failed`,
    },
  })

  if (sched.postDigest && sched.digestChannel) {
    const body =
      summaries.length === 0
        ? `Forum scan ran — no active clients with context today.`
        : `Daily forum scan — ${ran} client run(s), ${failed} failed.\n\n${summaries.join('\n')}`
    await notifyDiscord(sched.digestChannel as DiscordChannelKey, {
      content: body.slice(0, 1900),
    })
  }

  return { ran, failed }
}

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
    include: { skill: { select: { id: true, name: true } } },
  })

  let ran = 0
  let failed = 0

  for (const sched of due) {
    if (sched.targetScope === 'ALL_ACTIVE_CLIENTS') {
      try {
        const out = await runFanOutSchedule(sched, now)
        ran += out.ran
        failed += out.failed
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[scheduler] fan-out failed for ${sched.id}:`, msg)
        failed += 1
      }
      continue
    }
    try {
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
