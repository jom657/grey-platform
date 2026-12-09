import { formatCost, formatDuration, formatTokens } from '../format'

describe('formatTokens', () => {
  it('formats counts', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(18_200)).toBe('18.2k')
    expect(formatTokens(184_000)).toBe('184k')
    expect(formatTokens(1_200_000)).toBe('1.2M')
  })
})

describe('formatCost', () => {
  it('formats dollars', () => {
    expect(formatCost(0.41)).toBe('≈ $0.41')
    expect(formatCost(0.004)).toBe('< $0.01')
    expect(formatCost(12.3)).toBe('≈ $12.30')
  })
})

describe('formatDuration', () => {
  it('formats seconds', () => {
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(92)).toBe('1m 32s')
    expect(formatDuration(3900)).toBe('1h 5m')
  })
})
