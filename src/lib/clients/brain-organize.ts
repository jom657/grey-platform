import { BRAIN_SECTIONS, type ClientBrain } from './brain'

/** Build the one-shot LLM prompt that distributes a freeform context blob into
 * the Brain's labeled sections, forcing every fact into a section or `unsorted`. */
export function buildOrganizePrompt(rawText: string): { system: string; user: string } {
  const sectionLines = BRAIN_SECTIONS.map(
    (s) => `- ${s.group}.${s.key} — ${s.label}: ${s.prompt}`
  ).join('\n')

  const system = [
    "You organize a marketing client's freeform context into labeled sections for an AI knowledge base.",
    '',
    'SECTIONS (group.key — Label: what belongs there):',
    sectionLines,
    '',
    'RULES:',
    '- Read the client context and sort EVERY fact into the single most appropriate section.',
    '- Preserve the wording; lightly tidy but never invent, embellish, or drop facts.',
    '- Anything that does not clearly belong in a section goes into "unsorted", verbatim.',
    '- Every sentence of the source must appear in exactly one place — a section or unsorted.',
    '',
    'OUTPUT: Return ONLY a JSON object (no markdown fences, no commentary) with this shape:',
    '{"core":{"businessSnapshot":"","voiceTone":"","services":"","audience":"","dosDonts":""},"extended":{"differentiators":"","competitors":"","reportingPrefs":"","keyLinks":""},"unsorted":""}',
    'Use "" for a section that has no content.',
  ].join('\n')

  const user = `Client context to organize:\n\n${rawText}`
  return { system, user }
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const s = raw.trim()
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start === -1 || end === -1 || end < start) {
    throw new Error('No JSON object found in the response.')
  }
  const parsed = JSON.parse(s.slice(start, end + 1))
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Response was not a JSON object.')
  }
  return parsed as Record<string, unknown>
}

/** Parse the LLM's JSON distribution and merge it onto `existing` (AI values win
 * where present; existing values are kept where the AI returned nothing). Returns
 * the merged Brain plus the `unsorted` residual. Throws if the response has no
 * parseable JSON object. */
export function parseOrganizedBrain(
  raw: string,
  existing: ClientBrain
): { brain: ClientBrain; unsorted: string } {
  const json = extractJsonObject(raw)
  const core = { ...existing.core }
  const extended = { ...existing.extended }

  for (const s of BRAIN_SECTIONS) {
    const bucket = (json[s.group] ?? {}) as Record<string, unknown>
    const v = bucket[s.key]
    if (typeof v === 'string' && v.trim()) {
      if (s.group === 'core') (core as Record<string, string>)[s.key] = v.trim()
      else (extended as Record<string, string>)[s.key] = v.trim()
    }
  }

  const unsorted = typeof json.unsorted === 'string' ? json.unsorted.trim() : ''
  return { brain: { ...existing, core, extended }, unsorted }
}
