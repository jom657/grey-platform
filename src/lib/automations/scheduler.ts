import { featureClientWhere } from '@/lib/agencies/features'
import { automationFeature } from '@/lib/agencies/constants'
import prisma from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { executeSkill } from '@/lib/agents/skills/executor'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'
import { maybeSendLeadDigest } from './lead-digest'
import { maybeSendClientDiscordDigest } from './discord-digest'
import { SEO_AUTOPILOT_KEY } from '@/lib/seo-autopilot/constants'
import { BLOG_AUTOMATION_KEY } from '@/lib/blog/constants'
import { HIGHLIGHTS_KEY } from '@/lib/highlights/constants'

const FANOUT_CONCURRENCY = 3

export type DueAutomation = Prisma.AutomationGetPayload<{
  include: { skill: { select: { id: true; name: true } } }
}>

// Run one automation's skill against a single client: create the SkillRun
// (with the client's aiContext injected downstream via clientAccountId), run
// it, and return a one-line summary. Shared by the scheduled fan-out and the
// manual per-client "Run now" trigger. Never throws — errors become the summary.
export async function runClientOnce(params: {
  skillId: string
  skillName: string
  baseInput: Record<string, unknown>
  clientAccountId: string
  clientName: string
  // When set, a successful run sends the new-thread WhatsApp digest to this
  // client (if opted in). Passed by both the scheduled and manual callers.
  automationId?: string
}): Promise<{ ok: boolean; summary: string }> {
  try {
    // Capture the boundary BEFORE the run so the digest picks up only the
    // ForumMention rows this run logged (foundAt > since).
    const since = new Date()
    const run = await prisma.skillRun.create({
      data: {
        clientAccountId: params.clientAccountId,
        automationId: params.automationId ?? null,
        skillId: params.skillId,
        skillName: params.skillName,
        input: {
          ...params.baseInput,
          clientAccountId: params.clientAccountId,
          clientName: params.clientName,
        } as Prisma.InputJsonValue,
        status: 'QUEUED',
      },
    })
    // Automations never use an LLM API: PROMPT_ONLY skills run on the sidecar too.
    const out = await executeSkill(run.id, { forceSystemDefault: true, viaSidecar: true })
    const summary =
      typeof out.result === 'string' ? out.result : out.success ? 'done' : (out.error ?? 'failed')

    if (out.success && params.automationId) {
      await maybeSendLeadDigest({
        automationId: params.automationId,
        clientAccountId: params.clientAccountId,
        clientName: params.clientName,
        since,
      })
    }
    return { ok: out.success, summary }
  } catch (e) {
    return { ok: false, summary: e instanceof Error ? e.message : String(e) }
  }
}

// Run one automation: fan out over its ENROLLED + eligible clients (Active,
// non-empty aiContext), one SkillRun each, then one digest from the run
// summaries. Claims the row (advances nextRunAt) BEFORE the batch so a long
// batch can't be double-fired by the next per-minute tick.
export async function runAutomation(
  automation: DueAutomation,
  now: Date,
): Promise<{ ran: number; failed: number }> {
  await prisma.automation.update({
    where: { id: automation.id },
    data: { nextRunAt: computeNextRun(automation.cronExpr, now), lastRunAt: now },
  })

  // SEO Autopilot has its own enrollment (on by default, no AI Context needed).
  if (automation.key === SEO_AUTOPILOT_KEY) {
    const { runSeoAutopilotFanout } = await import('@/lib/seo-autopilot/fanout')
    return runSeoAutopilotFanout(automation, now)
  }
  // Monthly Highlights drafts through its own pipeline and needs a linked
  // analytics client, not AI Context.
  if (automation.key === HIGHLIGHTS_KEY) {
    const { runHighlightsFanout } = await import('@/lib/highlights/automation')
    return runHighlightsFanout(automation, now)
  }

  const enrollments = await prisma.automationClient.findMany({
    where: {
      automationId: automation.id,
      enabled: true,
      clientAccount: {
        status: 'ACTIVE',
        aiContext: { not: null },
        NOT: { aiContext: '' },
        ...featureClientWhere(automationFeature(automation.key)),
      },
    },
    select: { clientAccount: { select: { id: true, businessName: true } } },
  })
  let clients = enrollments.map((e) => e.clientAccount)

  const baseInput = (automation.input ?? {}) as Record<string, unknown>
  const summaries: string[] = []

  // Blog & Social only: skip clients that aren't due before starting a run.
  let notDue = 0
  if (automation.key === BLOG_AUTOMATION_KEY) {
    const { filterDueBlogClients } = await import('@/lib/blog/due')
    const r = await filterDueBlogClients(clients, now)
    clients = r.due
    notDue = r.notDue
  }
  let ran = 0
  let failed = 0

  for (let i = 0; i < clients.length; i += FANOUT_CONCURRENCY) {
    const batch = clients.slice(i, i + FANOUT_CONCURRENCY)
    const results = await Promise.all(
      batch.map(async (c) => {
        const r = await runClientOnce({
          skillId: automation.skillId,
          skillName: automation.skill.name,
          baseInput,
          clientAccountId: c.id,
          clientName: c.businessName,
          automationId: automation.id,
        })
        // Per-client Discord summary (opt-in per client via the Clients tab
        // toggle). No-op unless the client has discordDigest on + the automation
        // has a digestChannel. Fires the moment each client finishes.
        await maybeSendClientDiscordDigest({
          automationId: automation.id,
          clientAccountId: c.id,
          clientName: c.businessName,
          summary: r.summary,
        })
        return { name: c.businessName, ok: r.ok, summary: r.summary }
      }),
    )
    for (const r of results) {
      if (r.ok) ran += 1
      else failed += 1
      // Aggregate roll-up stays one line per client: take just the first line of
      // the (now multi-line) per-client summary — its overall-status headline.
      const headline = r.summary.split('\n')[0]?.trim() || r.summary
      summaries.push(`**${r.name}** — ${headline}`)
    }
  }

  await prisma.automation.update({
    where: { id: automation.id },
    data: {
      lastRunOk: failed === 0,
      lastRunError: failed === 0 ? null : `${failed} client run(s) failed`,
    },
  })

  if (automation.digestChannel) {
    const skipped = notDue > 0 ? ` ${notDue} not due.` : ''
    const body =
      summaries.length === 0
        ? notDue > 0
          ? `${automation.name} ran — ${notDue} not due.`
          : `${automation.name} ran — no enrolled clients with context.`
        : `${automation.name} — ${ran} client run(s), ${failed} failed.${skipped}\n\n${summaries.join('\n')}`
    await notifyDiscord(automation.digestChannel as DiscordChannelKey, { content: body.slice(0, 1900) })
  }

  return { ran, failed }
}

// Per-minute pass: run every enabled automation whose nextRunAt has passed.
export async function tickAutomations(): Promise<{ ran: number; failed: number }> {
  const now = new Date()
  const due = await prisma.automation.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 20,
    include: { skill: { select: { id: true, name: true } } },
  })

  let ran = 0
  let failed = 0
  for (const automation of due) {
    try {
      const out = await runAutomation(automation, now)
      ran += out.ran
      failed += out.failed
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[automations] tick failed for ${automation.id}:`, msg)
      try {
        await prisma.automation.update({
          where: { id: automation.id },
          data: { nextRunAt: computeNextRun(automation.cronExpr, new Date()), lastRunOk: false, lastRunError: msg },
        })
      } catch {
        /* ignore */
      }
      failed += 1
    }
  }
  return { ran, failed }
}
