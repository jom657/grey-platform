// In-process bookkeeping for agent chat runs: the abort controller of each running message (so
// Stop can cancel it) and the run places in use. Kept on globalThis: Next loads
// separate copies of this module for instrumentation (the worker that registers runs) and server
// actions (Stop), so plain module state wouldn't be shared between them. One process only: with
// more than one replica, Stop and the run places would only see this process's runs.
import type { AgentAccess } from '@prisma/client'

type Shared = { runs: Map<string, AbortController>; agencyRuns: Set<string>; teamRuns: number }
const g = globalThis as typeof globalThis & { __agencyAgentRuns?: Shared }
const shared = (g.__agencyAgentRuns ??= { runs: new Map(), agencyRuns: new Set(), teamRuns: 0 })
const runs = shared.runs

/** A fresh abort controller for this message's run. Replaces any earlier one. */
export function registerRun(messageId: string): AbortController {
  const controller = new AbortController()
  runs.set(messageId, controller)
  return controller
}

/** Aborts the message's run. False when it isn't running in this process. */
export function abortRun(messageId: string): boolean {
  const controller = runs.get(messageId)
  if (!controller) return false
  controller.abort()
  return true
}

export function unregisterRun(messageId: string): void {
  runs.delete(messageId)
}

/** Agent runs in parallel over all agencies: AGENT_MAX_CONCURRENT, default 2. */
export function maxConcurrentRuns(): number {
  const n = Number.parseInt(process.env.AGENT_MAX_CONCURRENT ?? '', 10)
  return Number.isFinite(n) && n >= 1 ? n : 2
}

/** How many of those our team's runs may take: all but one, so they never fill every place (the sidecar's rule too). */
export function teamRunMax(): number {
  return Math.max(1, maxConcurrentRuns() - 1)
}

type RunSlot = { agencyId: string; access: AgentAccess }

/**
 * Takes a run place, or returns false when none is free: one AGENCY run per agency, and `teamRunMax()`
 * TEAM runs over all agencies together. Neither level takes the other's place.
 */
export function acquireRunSlot({ agencyId, access }: RunSlot): boolean {
  if (access === 'TEAM') {
    if (shared.teamRuns >= teamRunMax()) return false
    shared.teamRuns++
    return true
  }
  if (shared.agencyRuns.has(agencyId)) return false
  shared.agencyRuns.add(agencyId)
  return true
}

/** Frees a place taken with the same agency and level. */
export function releaseRunSlot({ agencyId, access }: RunSlot): void {
  if (access === 'TEAM') shared.teamRuns = Math.max(0, shared.teamRuns - 1)
  else shared.agencyRuns.delete(agencyId)
}
