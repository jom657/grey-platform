import { substituteVariables, parseFirstNameFromEmail } from '../substitute'

describe('substituteVariables', () => {
  it('replaces a single token with its value', () => {
    expect(substituteVariables('Hello {{name}}', { name: 'Sam' })).toBe('Hello Sam')
  })

  it('replaces multiple distinct tokens', () => {
    expect(
      substituteVariables('{{greeting}}, {{name}}!', { greeting: 'Hi', name: 'Sam' }),
    ).toBe('Hi, Sam!')
  })

  it('replaces repeated tokens (all occurrences)', () => {
    expect(substituteVariables('{{x}} and {{x}}', { x: 'A' })).toBe('A and A')
  })

  it('leaves unknown tokens unchanged for visibility', () => {
    expect(substituteVariables('Hi {{name}}, your {{thing}}', { name: 'Sam' })).toBe(
      'Hi Sam, your {{thing}}',
    )
  })

  it('substitutes empty string for explicitly-empty values', () => {
    expect(substituteVariables('Hi {{name}}', { name: '' })).toBe('Hi ')
  })

  it('does not match tokens with internal whitespace', () => {
    expect(substituteVariables('Hi {{ name }}', { name: 'Sam' })).toBe('Hi {{ name }}')
  })

  it('does not expand nested templates from values', () => {
    // value containing {{other}} should be inserted literally, not re-substituted
    expect(
      substituteVariables('{{x}}', { x: '{{y}}', y: 'BAD' }),
    ).toBe('{{y}}')
  })

  it('handles a body with no tokens', () => {
    expect(substituteVariables('Plain text', { foo: 'bar' })).toBe('Plain text')
  })
})

describe('parseFirstNameFromEmail', () => {
  it('returns the local-part split before a dot or underscore', () => {
    expect(parseFirstNameFromEmail('sam.smith@example.com')).toBe('Sam')
    expect(parseFirstNameFromEmail('sam_smith@example.com')).toBe('Sam')
  })

  it('falls back to the whole local-part when no separator', () => {
    expect(parseFirstNameFromEmail('sam@example.com')).toBe('Sam')
  })

  it('capitalizes the first letter only', () => {
    expect(parseFirstNameFromEmail('SAM@example.com')).toBe('Sam')
    expect(parseFirstNameFromEmail('sam@example.com')).toBe('Sam')
  })

  it('returns empty string for unparseable input', () => {
    expect(parseFirstNameFromEmail(null)).toBe('')
    expect(parseFirstNameFromEmail('')).toBe('')
    expect(parseFirstNameFromEmail('no-at-sign')).toBe('')
  })

  it('strips leading numbers / weird chars from the local-part', () => {
    expect(parseFirstNameFromEmail('123sam@example.com')).toBe('Sam')
  })
})
