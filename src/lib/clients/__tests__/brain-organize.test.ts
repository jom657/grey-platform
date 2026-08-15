import { parseOrganizedBrain, buildOrganizePrompt } from '../brain-organize'
import { emptyBrain, type ClientBrain } from '../brain'

describe('parseOrganizedBrain', () => {
  it('fills sections from fenced JSON and captures unsorted', () => {
    const raw = '```json\n{"core":{"voiceTone":"Warm"},"extended":{},"unsorted":"leftover"}\n```'
    const { brain, unsorted } = parseOrganizedBrain(raw, emptyBrain())
    expect(brain.core.voiceTone).toBe('Warm')
    expect(unsorted).toBe('leftover')
  })
  it('ignores unknown keys', () => {
    const raw = '{"core":{"bogus":"x","services":"S"},"extended":{},"unsorted":""}'
    const { brain } = parseOrganizedBrain(raw, emptyBrain())
    expect((brain.core as Record<string, unknown>).bogus).toBeUndefined()
    expect(brain.core.services).toBe('S')
  })
  it('keeps an existing section when the AI omits it', () => {
    const existing: ClientBrain = {
      ...emptyBrain(),
      core: { ...emptyBrain().core, audience: 'Homeowners' },
    }
    const raw = '{"core":{"voiceTone":"Warm"},"extended":{}}'
    const { brain } = parseOrganizedBrain(raw, existing)
    expect(brain.core.audience).toBe('Homeowners')
    expect(brain.core.voiceTone).toBe('Warm')
  })
  it('throws on non-JSON output', () => {
    expect(() => parseOrganizedBrain('sorry, I cannot', emptyBrain())).toThrow()
  })
})

describe('buildOrganizePrompt', () => {
  it('includes every section label, a JSON instruction, and the raw text', () => {
    const { system, user } = buildOrganizePrompt('my business is plumbing')
    expect(system).toContain('Voice & tone')
    expect(system).toContain('unsorted')
    expect(system.toLowerCase()).toContain('json')
    expect(user).toContain('my business is plumbing')
  })
})
