import {
  clientBrainSchema,
  emptyBrain,
  renderBrainToMarkdown,
  computeCompleteness,
  migrateAiContextToBrain,
  renderBrainSections,
  CORE_SECTION_KEYS,
  BRAIN_SECTIONS,
  ALL_SECTION_KEYS,
  parsePairLines,
  parseListLines,
  stampBrainChanges,
  BrainConflictError,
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
  it('has 5 core + 4 extended + 4 marketing', () => {
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'core')).toHaveLength(5)
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'extended')).toHaveLength(4)
    expect(BRAIN_SECTIONS.filter((s) => s.group === 'marketing')).toHaveLength(4)
  })
})

describe('emptyBrain', () => {
  it('is a valid empty brain', () => {
    const b = emptyBrain()
    expect(b.version).toBe(1)
    expect(clientBrainSchema.safeParse(b).success).toBe(true)
    expect(computeCompleteness(b)).toEqual({ filled: 0, total: 17, pct: 0 })
  })
})

describe('clientBrainSchema', () => {
  it('accepts a full brain', () => expect(clientBrainSchema.safeParse(full()).success).toBe(true))
  it('rejects a wrong version', () => {
    expect(clientBrainSchema.safeParse({ ...full(), version: 3 }).success).toBe(false)
  })
})

describe('computeCompleteness', () => {
  it('counts filled sections out of 17', () => {
    expect(computeCompleteness(full())).toEqual({ filled: 9, total: 17, pct: 53 })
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

const V1_MD = [
  '## Business snapshot\n\nPlumber in Austin',
  '## Voice & tone\n\nWarm, local',
  '## Services & offers\n\nDrains',
  '## Audience\n\nHomeowners',
  "## Do's & Don'ts\n\nNo jargon",
  '## Differentiators & proof\n\n24/7',
  '## Competitors\n\nRoolPlumb',
  '## Reporting & comms\n\nMonthly',
  '## Key links & assets\n\ngbp.example',
].join('\n\n')

const v2 = (): ClientBrain => ({
  ...full(),
  version: 2,
  marketing: { offers: '10% off' },
  serviceAreas: ['Austin', 'Round Rock'],
  targetKeywords: [{ keyword: 'drain cleaning austin', url: 'https://x.test/drains' }],
})

describe('brain v2', () => {
  it('parses a v1 brain unchanged', () => {
    expect(clientBrainSchema.safeParse(full()).success).toBe(true)
    expect(renderBrainToMarkdown(full())).toBe(V1_MD)
  })
  it('accepts version 2 with marketing and lists', () => {
    expect(clientBrainSchema.safeParse(v2()).success).toBe(true)
  })
  it('emptyBrain has marketing bucket', () => {
    expect(emptyBrain().marketing).toEqual({})
  })
  it('renders lists in markdown', () => {
    const md = renderBrainToMarkdown(v2())
    expect(md).toContain('## Service areas\n\n- Austin\n- Round Rock')
    expect(md).toContain('## Target keywords\n\n- drain cleaning austin — https://x.test/drains')
    expect(md).toContain('## Offers & promotions\n\n10% off')
  })
  it('renderBrainSections renders a list by key', () => {
    expect(renderBrainSections(v2(), ['serviceAreas'])).toBe('## Service areas\n\n- Austin\n- Round Rock')
  })
  it('never renders credentials by default', () => {
    const b = { ...v2(), credentials: 'pw' }
    expect(renderBrainToMarkdown(b)).not.toContain('pw')
    expect(renderBrainSections(b, ALL_SECTION_KEYS)).not.toContain('pw')
  })
  it('completeness counts 17', () => {
    expect(computeCompleteness(emptyBrain()).total).toBe(17)
  })
  it('CORE_SECTION_KEYS unchanged', () => {
    expect(CORE_SECTION_KEYS).toEqual(['businessSnapshot', 'voiceTone', 'services', 'audience', 'dosDonts'])
  })
  it('ALL_SECTION_KEYS has 13 sections + 4 lists', () => {
    expect(ALL_SECTION_KEYS).toHaveLength(17)
  })
  it('rejects oversize lists', () => {
    const serviceAreas = Array.from({ length: 51 }, (_, i) => `Area ${i}`)
    expect(clientBrainSchema.safeParse({ ...v2(), serviceAreas }).success).toBe(false)
  })
})

describe('parsePairLines', () => {
  it('splits on first pipe, dedupes, strips bullets', () => {
    expect(parsePairLines('- a | 1\n\nA|2\nb |\n3. c | d', 10)).toEqual([
      { a: 'a', b: '1' },
      { a: 'b' },
      { a: 'c', b: 'd' },
    ])
  })
  it('caps at max', () => {
    const text = Array.from({ length: 300 }, (_, i) => `k${i}`).join('\n')
    expect(parsePairLines(text, 50)).toHaveLength(50)
  })
})

describe('parseListLines', () => {
  it('one per line, strips bullets, dedupes, no title-casing', () => {
    expect(parseListLines('- austin\n2) Round Rock\nAustin\n\n', 10)).toEqual(['austin', 'Round Rock'])
  })
  it('drops over 80 chars and caps', () => {
    expect(parseListLines('x'.repeat(81), 10)).toEqual([])
    expect(parseListLines('a\nb\nc', 2)).toEqual(['a', 'b'])
  })
})

describe('stampBrainChanges', () => {
  const at = '2026-12-08T10:00:00.000Z'

  it('stamps only changed keys', () => {
    const prev: ClientBrain = {
      ...full(),
      sectionMeta: { businessSnapshot: { at: 'old', by: 'Ann', source: 'manual' } },
    }
    const next: ClientBrain = {
      ...prev,
      core: { ...prev.core, voiceTone: 'Punchy' },
      serviceAreas: ['Austin'],
    }
    const out = stampBrainChanges(prev, next, 'Bo', at)
    expect(Object.keys(out.sectionMeta ?? {}).sort()).toEqual(['businessSnapshot', 'serviceAreas', 'voiceTone'])
    expect(out.sectionMeta?.voiceTone).toMatchObject({ at, by: 'Bo' })
    expect(out.sectionMeta?.serviceAreas).toMatchObject({ at, by: 'Bo' })
    expect(out.sectionMeta?.businessSnapshot).toEqual({ at: 'old', by: 'Ann', source: 'manual' })
    expect(out.updatedAt).toBe(at)
  })

  it('stamping a v1 brain writes version 2 and keeps all text', () => {
    const prev = full()
    const out = stampBrainChanges(prev, { ...full(), custom: [{ label: 'X', content: 'y' }], legacy: 'old' }, 'Bo', at)
    expect(out.version).toBe(2)
    expect(out.core).toEqual(prev.core)
    expect(out.extended).toEqual(prev.extended)
    expect(out.custom).toEqual([{ label: 'X', content: 'y' }])
    expect(out.legacy).toBe('old')
    expect(out.sectionMeta ?? {}).toEqual({})
  })

  it('clears needsReview on manual change', () => {
    const prev: ClientBrain = {
      ...full(),
      sectionMeta: { voiceTone: { at: 'old', by: 'Agent', source: 'agent', needsReview: true } },
    }
    const next: ClientBrain = { ...prev, core: { ...prev.core, voiceTone: 'New' } }
    const out = stampBrainChanges(prev, next, 'Bo', at)
    expect(out.sectionMeta?.voiceTone).toEqual({ at, by: 'Bo', source: 'manual' })
  })

  it('does not change meta for whitespace-only edits', () => {
    const prev = full()
    const next = { ...full(), core: { ...prev.core, voiceTone: ' Warm, local ' } }
    expect(stampBrainChanges(prev, next, 'Bo', at).sectionMeta ?? {}).toEqual({})
  })

  it('uses the given source', () => {
    const out = stampBrainChanges(full(), { ...full(), core: { ...full().core, audience: 'Z' } }, 'API', at, 'agent')
    expect(out.sectionMeta?.audience?.source).toBe('agent')
  })
})

describe('BrainConflictError', () => {
  it('has the reload message', () => {
    expect(new BrainConflictError().message).toBe('This Brain changed. Reload to see the latest.')
  })
})
