'use server'

import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { launchAgents } from '@/lib/agency-agents/launch'

type Result = { ok: true } | { error: string }

async function teamRole(): Promise<string | null> {
  const session = await auth()
  if (!session?.user?.id) return null
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
  return user?.role ?? null
}

/** ADMIN only. Turning it on gives every agency the AI agents keys; turning it off only clears the switch. */
export async function setAgentsLaunched(on: boolean): Promise<Result> {
  if ((await teamRole()) !== 'ADMIN') return { error: 'Forbidden' }
  if (on) await launchAgents()
  else await prisma.systemSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: { agentsLaunched: false } })
  revalidatePath('/admin/agencies')
  revalidatePath('/', 'layout')
  return { ok: true }
}

/** ADMIN or MANAGER. `capUsd` is dollars from 0 to 1000 with at most two decimals, or null for the default. */
export async function setAgencyAgentDataCap(agencyId: string, capUsd: number | null): Promise<Result> {
  const role = await teamRole()
  if (role !== 'ADMIN' && role !== 'MANAGER') return { error: 'Forbidden' }
  if (
    capUsd !== null &&
    (!Number.isFinite(capUsd) || capUsd < 0 || capUsd > 1000 || Math.abs(capUsd * 100 - Math.round(capUsd * 100)) > 1e-6)
  ) {
    return { error: 'The cap must be a dollar amount from 0 to 1000' }
  }
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } })
  if (!agency) return { error: 'Agency not found' }
  await prisma.agency.update({ where: { id: agencyId }, data: { agentMonthlyDataCapUsd: capUsd } })
  revalidatePath('/portal/agents')
  revalidatePath('/admin/agencies')
  return { ok: true }
}

/** ADMIN or MANAGER. `cap` is a whole number from 0 to 100000, or null for the default. */
export async function setAgencyAgentRunCap(agencyId: string, cap: number | null): Promise<Result> {
  const role = await teamRole()
  if (role !== 'ADMIN' && role !== 'MANAGER') return { error: 'Forbidden' }
  if (cap !== null && (!Number.isInteger(cap) || cap < 0 || cap > 100000)) {
    return { error: 'The cap must be a whole number from 0 to 100000' }
  }
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } })
  if (!agency) return { error: 'Agency not found' }
  await prisma.agency.update({ where: { id: agencyId }, data: { agentMonthlyRunCap: cap } })
  revalidatePath('/admin/agencies')
  revalidatePath(`/admin/agencies/${agencyId}`)
  return { ok: true }
}

/** ADMIN or MANAGER. `cap` is a whole number from 0 to 100000, or null for the default. */
export async function setAgencyAgentImageCap(agencyId: string, cap: number | null): Promise<Result> {
  const role = await teamRole()
  if (role !== 'ADMIN' && role !== 'MANAGER') return { error: 'Forbidden' }
  if (cap !== null && (!Number.isInteger(cap) || cap < 0 || cap > 100000)) {
    return { error: 'The cap must be a whole number from 0 to 100000' }
  }
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } })
  if (!agency) return { error: 'Agency not found' }
  await prisma.agency.update({ where: { id: agencyId }, data: { agentMonthlyImageCap: cap } })
  revalidatePath('/portal/agents')
  revalidatePath('/admin/agencies')
  revalidatePath(`/admin/agencies/${agencyId}`)
  return { ok: true }
}
