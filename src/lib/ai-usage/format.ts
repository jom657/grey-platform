// Pure display helpers for token usage (reused by the portal and team usage pages).

/** 0, 950, 18.2k (one decimal below 100k), 184k, 1.2M. A whole number drops the ".0". */
export function formatTokens(n: number): string {
  const v = Math.max(0, Math.round(n))
  if (v < 1000) return String(v)
  if (v < 100_000) return `${Math.round(v / 100) / 10}k`
  if (v < 1_000_000) return `${Math.round(v / 1000)}k`
  return `${Math.round(v / 100_000) / 10}M`
}

/** ≈ $0.41, or "< $0.01" below half a cent. */
export function formatCost(usd: number): string {
  if (usd < 0.005) return '< $0.01'
  return `≈ $${usd.toFixed(2)}`
}

/** 45s, 1m 32s, 1h 5m. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}
