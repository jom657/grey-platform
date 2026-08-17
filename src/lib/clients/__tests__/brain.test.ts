import {
  clientBrainSchema,
  emptyBrain,
  renderBrainToMarkdown,
  computeCompleteness,
  migrateAiContextToBrain,
  renderBrainSections,
  CORE_SECTION_KEYS,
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

describe('CORE_SECTION_KEYS', () => {
  it('is the 5 core keys', () => {
    expect(CORE_SECTION_KEYS).toEqual([
      'businessSnapshot',
      'voiceTone',
      'services',
      'audience',
      'dosDonts',
    ])
  })
})

describe('renderBrainSections', () => {
  const brain: ClientBrain = {
    version: 1,
    core: { voiceTone: 'Warm', audience: 'Homeowners' },
    extended: { competitors: 'RoolPlumb' },
    legacy: 'leftover junk',
  }
  it('renders only the requested sections, in canonical order, skipping empties', () => {
    const md = renderBrainSections(brain, ['audience', 'voiceTone', 'services'])
    expect(md).toBe('## Voice & tone\n\nWarm\n\n## Audience\n\nHomeowners')
  })
  it('never includes legacy even if requested keys are empty', () => {
    expect(renderBrainSections(brain, ['services'])).toBe('')
  })
  it('can render an extended section', () => {
    expect(renderBrainSections(brain, ['competitors'])).toBe('## Competitors\n\nRoolPlumb')
  })
})

describe('custom sections', () => {
  const brain: ClientBrain = {
    version: 1,
    core: { voiceTone: 'Warm' },
    extended: {},
    custom: [
      { label: 'Promo links', content: 'https://promo.example' },
      { label: '  ', content: 'no label — skipped' },
      { label: 'Empty one', content: '' },
    ],
    legacy: 'raw notes',
  }
  it('schema accepts custom sections', () => {
    expect(clientBrainSchema.safeParse(brain).success).toBe(true)
  })
  it('renderBrainToMarkdown includes non-empty custom sections after fixed, before Imported', () => {
    const md = renderBrainToMarkdown(brain)
    expect(md).toContain('## Promo links\n\nhttps://promo.example')
    expect(md).not.toContain('no label') // blank label skipped
    expect(md).not.toContain('## Empty one') // blank content skipped
    // ordering: fixed (Voice & tone) → custom (Promo links) → Imported
    expect(md.indexOf('## Voice & tone')).toBeLessThan(md.indexOf('## Promo links'))
    expect(md.indexOf('## Promo links')).toBeLessThan(md.indexOf('## Imported context'))
  })
  it('renderBrainSections can target a custom section by its label', () => {
    expect(renderBrainSections(brain, ['Promo links'])).toBe('## Promo links\n\nhttps://promo.example')
  })
})
