const settingsUpsert = jest.fn()
const agencyFindMany = jest.fn()
const agencyUpdate = jest.fn()
const tx = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    systemSettings: { upsert: (...a: unknown[]) => settingsUpsert(...a) },
    agency: {
      findMany: (...a: unknown[]) => agencyFindMany(...a),
      update: (...a: unknown[]) => agencyUpdate(...a),
    },
    $transaction: (...a: unknown[]) => tx(...a),
  },
}))

import { agentsLaunched, defaultFeaturesForNewAgency, launchAgents } from '../launch'
import { AGENTS_FEATURE, AGENT_FEATURE_KEYS } from '../features'

const FIVE = [AGENTS_FEATURE, ...AGENT_FEATURE_KEYS]

beforeEach(() => {
  jest.resetAllMocks()
  tx.mockImplementation(async (ops: unknown[]) => ops)
  agencyUpdate.mockImplementation((a: unknown) => a)
})

describe('launchAgents', () => {
  it('has the five keys (tool:agents + four agent:*)', () => {
    expect(FIVE).toHaveLength(5)
  })

  it('adds the keys once, without duplicates, and sets the switch', async () => {
    agencyFindMany.mockResolvedValue([
      { id: 'a', features: ['tool:lsa'] },
      { id: 'b', features: ['tool:agents', 'agent:seo', 'tool:gbp'] },
    ])
    const r = await launchAgents()
    expect(r).toEqual({ agencies: 2 })
    const saved = agencyUpdate.mock.calls.map((c) => c[0].data.features as string[])
    for (const f of saved) {
      expect(new Set(f).size).toBe(f.length)
      for (const k of FIVE) expect(f).toContain(k)
    }
    expect(saved[0]).toContain('tool:lsa')
    expect(saved[1]).toContain('tool:gbp')
    expect(settingsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { agentsLaunched: true } }),
    )
  })

  it('running twice leaves no duplicates', async () => {
    agencyFindMany.mockResolvedValue([{ id: 'a', features: [...FIVE] }])
    await launchAgents()
    const f = agencyUpdate.mock.calls[0][0].data.features as string[]
    expect(f.length).toBe(5)
  })
})

describe('defaultFeaturesForNewAgency', () => {
  it('returns the input unchanged before launch', async () => {
    settingsUpsert.mockResolvedValue({ agentsLaunched: false })
    expect(await defaultFeaturesForNewAgency(['tool:lsa'])).toEqual(['tool:lsa'])
  })
  it('adds the five keys after launch', async () => {
    settingsUpsert.mockResolvedValue({ agentsLaunched: true })
    const r = await defaultFeaturesForNewAgency(['tool:lsa'])
    expect(r).toEqual(['tool:lsa', ...FIVE])
  })
})

describe('agentsLaunched', () => {
  it('reads the switch', async () => {
    settingsUpsert.mockResolvedValue({ agentsLaunched: true })
    expect(await agentsLaunched()).toBe(true)
  })
})
