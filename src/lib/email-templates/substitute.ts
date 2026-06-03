/**
 * Replace every `{{name}}` occurrence in `template` with `vars[name]`.
 * Rules:
 *   - Token = exactly `{{` + identifier + `}}` (no internal whitespace).
 *   - Unknown identifiers are left as-is, so authoring mistakes are visible.
 *   - Values are inserted literally — no recursive expansion.
 *   - Identifiers match `[a-zA-Z_][a-zA-Z0-9_]*`.
 */
export function substituteVariables(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (match, name: string) => {
    return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match
  })
}

/**
 * Best-effort first-name extraction from an email address — used as a
 * fallback when `Client.contactName` isn't set. Returns `""` for unparseable
 * input so it substitutes to empty rather than leaking `null`.
 */
export function parseFirstNameFromEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return ''
  const at = email.indexOf('@')
  if (at <= 0) return ''
  const local = email.slice(0, at)
  // Split on . _ - then take the first alphabetic-prefixed piece.
  const pieces = local.split(/[._-]+/).filter(Boolean)
  const first = pieces[0] ?? ''
  // Strip leading non-letters (e.g., "123sam" → "sam"). Empty if nothing left.
  const cleaned = first.replace(/^[^a-zA-Z]+/, '')
  if (!cleaned) return ''
  return cleaned[0]!.toUpperCase() + cleaned.slice(1).toLowerCase()
}
