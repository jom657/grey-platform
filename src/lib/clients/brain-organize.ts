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
    '- Sort every concrete fact into the single most appropriate section. Be thorough — fill as many sections as the text reasonably supports, not just the obvious ones.',
    '- You MAY infer a section from clues: derive Voice & tone from taglines, slogans, and the wording/style of the text; derive Audience from the services plus the service area. Do this even when it is not stated verbatim.',
    '- But never fabricate specific facts (names, numbers, guarantees, URLs, awards) that the source does not support.',
    '- Preserve meaningful wording; lightly tidy. Never drop information.',
    '- Operational or technical leftovers that fit no section (tracking IDs, internal watch-items, sheet links, raw notes) go into "unsorted", verbatim.',
    '- Every part of the source must appear exactly once — in a section or in unsorted.',
    '',
    'OUTPUT: Return ONLY a JSON object (no markdown fences, no commentary) with this shape:',
    '{"core":{"businessSnapshot":"","voiceTone":"","services":"","audience":"","dosDonts":""},"extended":{"differentiators":"","competitors":"","reportingPrefs":"","keyLinks":""},"marketing":{"offers":"","conversionGoals":"","brandLook":"","writingSamples":""},"unsorted":""}',
    'Use "" for a section that genuinely has no content or basis for inference.',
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
  const marketing = { ...(existing.marketing ?? {}) }

  for (const s of BRAIN_SECTIONS) {
    const bucket = (json[s.group] ?? {}) as Record<string, unknown>
    const v = bucket[s.key]
    if (typeof v === 'string' && v.trim()) {
      const target = s.group === 'core' ? core : s.group === 'marketing' ? marketing : extended
      ;(target as Record<string, string>)[s.key] = v.trim()
    }
  }

  const unsorted = typeof json.unsorted === 'string' ? json.unsorted.trim() : ''
  return { brain: { ...existing, core, extended, marketing }, unsorted }
}
