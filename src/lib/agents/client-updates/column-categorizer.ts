import { getProvider } from '@/lib/agents/providers'
import { getComposerLLMConfig } from './composer-agent'
import type { TaskCategory } from './types'

const VALID_CATEGORIES: ReadonlyArray<TaskCategory> = ['completed', 'ongoing', 'issue', 'skip']

export function parseCategorizerResponse(
  raw: string,
  knownColumns: string[]
): Record<string, TaskCategory> | null {
  // Strip markdown code fences if present
  const stripped = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

  const result: Record<string, TaskCategory> = {}
  for (const col of knownColumns) {
    const v = (parsed as Record<string, unknown>)[col]
    if (typeof v === 'string' && (VALID_CATEGORIES as readonly string[]).includes(v)) {
      result[col] = v as TaskCategory
    } else if (col in (parsed as Record<string, unknown>)) {
      // Column was returned but value invalid → skip
      result[col] = 'skip'
    }
    // Missing column: not added; applyCategoryDefaults fills it later.
  }
  return result
}

export function applyCategoryDefaults(
  partial: Record<string, TaskCategory> | null,
  knownColumns: string[]
): Record<string, TaskCategory> {
  if (partial === null) {
    // Total failure: default everything to ongoing so member sees them and can adjust.
    return Object.fromEntries(knownColumns.map((c) => [c, 'ongoing'])) as Record<
      string,
      TaskCategory
    >
  }
  const result: Record<string, TaskCategory> = { ...partial }
  for (const col of knownColumns) {
    if (!(col in result)) result[col] = 'skip'
  }
  return result
}

export async function categorizeColumns(
  columnNames: string[]
): Promise<Record<string, TaskCategory>> {
  if (columnNames.length === 0) return {}
  // Dedupe (a project can have multiple subprojects with same column name)
  const unique = Array.from(new Set(columnNames))
  try {
    const config = await getComposerLLMConfig()
    const provider = await getProvider(config.provider)
    const result = await provider.chat({
      model: config.model,
      system:
        'You map kanban column names to ONE of these categories for client reporting: completed, ongoing, issue, skip. ' +
        'Use "completed" only for columns clearly meaning done/shipped. Use "ongoing" for active work. ' +
        'Use "issue" for blocked/stuck. Use "skip" for not-yet-started, backlog, archived, cancelled. ' +
        'Return JSON only — an object mapping each column name to a category. No prose, no code fences.',
      messages: [{ role: 'user', content: `Columns: ${JSON.stringify(unique)}` }],
      maxTokens: 512,
      temperature: 0,
      enablePromptCaching: false,
      signal: AbortSignal.timeout(30_000),
    })
    const parsed = parseCategorizerResponse(result.content, unique)
    return applyCategoryDefaults(parsed, unique)
  } catch {
    return applyCategoryDefaults(null, unique)
  }
}
