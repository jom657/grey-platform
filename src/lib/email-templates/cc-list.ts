/**
 * Resolve the final CC list for an outgoing email:
 *   - Trim entries, drop empties.
 *   - If sendCopy is true, append senderEmail unless it's already present
 *     (case-insensitive comparison).
 *
 * Pure function — lives outside the 'use server' boundary so it can be
 * unit-tested without dragging in the auth / Prisma import chain.
 */
export function resolveCcList(
  cc: string[],
  senderEmail: string,
  sendCopy: boolean,
): string[] {
  const trimmed = cc.map((c) => c.trim()).filter((c) => c.length > 0)
  if (!sendCopy) return trimmed
  const lower = trimmed.map((c) => c.toLowerCase())
  if (lower.includes(senderEmail.toLowerCase())) return trimmed
  return [...trimmed, senderEmail]
}
