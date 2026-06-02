import { resolveCcList } from '../cc-list'

describe('resolveCcList', () => {
  it('returns the provided list when sendCopyToSender is false', () => {
    expect(resolveCcList(['a@x.com', 'b@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
      'b@x.com',
    ])
  })

  it('appends the sender when sendCopyToSender is true', () => {
    expect(resolveCcList(['a@x.com'], 'me@x.com', true)).toEqual([
      'a@x.com',
      'me@x.com',
    ])
  })

  it('deduplicates (case-insensitive) when sender is already in the cc list', () => {
    expect(resolveCcList(['Me@x.com', 'a@x.com'], 'me@x.com', true)).toEqual([
      'Me@x.com',
      'a@x.com',
    ])
  })

  it('drops empty / whitespace entries', () => {
    expect(resolveCcList(['  ', '', 'a@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
    ])
  })
})
