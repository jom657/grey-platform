import {
  clientBrainSchema,
  emptyBrain,
  renderBrainToMarkdown,
  computeCompleteness,
  migrateAiContextToBrain,
  BRAIN_SECTIONS,
  type ClientBrain,
} from '../brain'

const full = (): ClientBrain => ({
  version: 1,
  core: {
    businessSnapshot: 'Plumber in Austin',
    voiceTone: 'Warm, local',
    services: 'Drains',
    audience: 'Homeowners',
    dosDonts: 'No jargon',
  },
  extended: {
    differentiators: '24/7',
    competitors: 'RoolPlumb',
    reportingPrefs: 'Monthly',
    keyLinks: 'gbp.example',
  },
})

describe('BRAIN_SECTIONS', () => {
  it('has 5 core + 4 extended', () => {
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'core')).toHaveLength(5)
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'extended')).toHaveLength(4)
  })
})

describe('emptyBrain', () => {
  it('is a valid empty brain', () => {
    const b = emptyBrain()
    expect(b.version).toBe(1)
    expect(clientBrainSchema.safeParse(b).success).toBe(true)
    expect(computeCompleteness(b)).toEqual({ filled: 0, total: 9, pct: 0 })
  })
})

describe('clientBrainSchema', () => {
  it('accepts a full brain', () => expect(clientBrainSchema.safeParse(full()).success).toBe(true))
  it('rejects a wrong version', () => {
    expect(clientBrainSchema.safeParse({ ...full(), version: 2 }).success).toBe(false)
  })
})

describe('computeCompleteness', () => {
  it('counts filled sections out of 9', () => {
    expect(computeCompleteness(full())).toEqual({ filled: 9, total: 9, pct: 100 })
  })
  it('ignores whitespace-only + the legacy field', () => {
    const b: ClientBrain = {
      ...emptyBrain(),
      core: { ...emptyBrain().core, voiceTone: '  ' },
      legacy: 'lots of text',
    }
    expect(computeCompleteness(b).filled).toBe(0)
  })
})

describe('renderBrainToMarkdown', () => {
  it('renders non-empty sections under labelled headings, skips empties', () => {
    const md = renderBrainToMarkdown({
      ...emptyBrain(),
      core: { ...emptyBrain().core, voiceTone: 'Warm, local' },
    })
    expect(md).toContain('## Voice & tone')
    expect(md).toContain('Warm, local')
    expect(md).not.toContain('## Audience')
  })
  it('appends legacy content under an Imported heading', () => {
    const md = renderBrainToMarkdown({ ...emptyBrain(), legacy: 'old blob' })
    expect(md).toContain('## Imported context')
    expect(md).toContain('old blob')
  })
})

describe('migrateAiContextToBrain', () => {
  it('parks a legacy blob in .legacy, leaving sections empty', () => {
    const b = migrateAiContextToBrain('# Voice\n- warm')
    expect(b.legacy).toBe('# Voice\n- warm')
    expect(computeCompleteness(b).filled).toBe(0)
  })
  it('returns an empty brain for null/blank', () => {
    expect(migrateAiContextToBrain(null).legacy).toBeUndefined()
    expect(migrateAiContextToBrain('   ').legacy).toBeUndefined()
  })
})
