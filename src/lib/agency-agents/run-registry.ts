// In-process bookkeeping for agent chat runs: the abort controller of each running message (so
// Stop can cancel it) and how many runs each agency has going. Kept on globalThis: Next loads
// separate copies of this module for instrumentation (the worker that registers runs) and server
// actions (Stop), so plain module state wouldn't be shared between them. One process only: with
// more than one replica, Stop and the per-agency limit would only see this process's runs.

type Shared = { runs: Map<string, AbortController>; agencySlots: Map<string, number> }
const g = globalThis as typeof globalThis & { __agencyAgentRuns?: Shared }
const shared = (g.__agencyAgentRuns ??= { runs: new Map(), agencySlots: new Map() })
const runs = shared.runs
const agencySlots = shared.agencySlots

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

function houseLimit(): number {
  const n = Number.parseInt(process.env.AGENT_HOUSE_CONCURRENT ?? '', 10)
  return Number.isFinite(n) && n >= 1 ? n : 3
}

/** Takes one of the agency's run slots: 1 at a time, the house agency AGENT_HOUSE_CONCURRENT (default 3). */
export function acquireAgencySlot(agencyId: string, isHouse: boolean): boolean {
  const limit = isHouse ? houseLimit() : 1
  const used = agencySlots.get(agencyId) ?? 0
  if (used >= limit) return false
  agencySlots.set(agencyId, used + 1)
  return true
}

export function releaseAgencySlot(agencyId: string): void {
  const used = agencySlots.get(agencyId) ?? 0
  if (used <= 1) agencySlots.delete(agencyId)
  else agencySlots.set(agencyId, used - 1)
}
