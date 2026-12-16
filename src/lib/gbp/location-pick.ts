// Which of a client's Business Profile locations a post goes to (parity review 2026-12-12: a client with
// several profiles could only ever post to the first). Pure, so the executor and the post helper share it.

export const GBP_LOCATION_GONE = "That Business Profile isn't linked to this client anymore. Dismiss this and ask the agent again."

/** The resource name for `locationId` among the client's linked names, or the first one when no id is given. */
export function pickGbpLocationName(names: string[], locationId?: string | null): string | null {
  if (!locationId) return names[0] ?? null
  return names.find((n) => n.endsWith(`/locations/${locationId}`)) ?? null
}
