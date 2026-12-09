const settingsUpsert = jest.fn()
const executeRaw = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    systemSettings: { upsert: (...a: unknown[]) => settingsUpsert(...a) },
    $executeRaw: (...a: unknown[]) => executeRaw(...a),
  },
}))

import { agentsLaunched, defaultFeaturesForNewAgency, launchAgents } from '../launch'
import { AGENTS_FEATURE, AGENT_FEATURE_KEYS } from '../features'

const FIVE = [AGENTS_FEATURE, ...AGENT_FEATURE_KEYS]

beforeEach(() => {
  jest.resetAllMocks()
})

describe('launchAgents', () => {
  it('has the five keys (tool:agents + four agent:*)', () => {
    expect(FIVE).toHaveLength(5)
  })

  it('sets the switch before the backfill, then backfills with the 5 keys in one statement', async () => {
    const order: string[] = []
    settingsUpsert.mockImplementation(async () => void order.push('switch'))
    executeRaw.mockImplementation(async () => {
      order.push('backfill')
      return 2
    })
    expect(await launchAgents()).toEqual({ agencies: 2 })
    expect(order).toEqual(['switch', 'backfill'])
    expect(settingsUpsert).toHaveBeenCalledWith(expect.objectContaining({ update: { agentsLaunched: true } }))
    expect(executeRaw).toHaveBeenCalledTimes(1)
    const [strings, ...params] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    expect(strings.join('?')).toContain('UPDATE "Agency"')
    expect(params[0]).toEqual(FIVE)
  })

  it('an agency created in the backfill window gets the keys: the switch is already on', async () => {
    let on = false
    settingsUpsert.mockImplementation(async (a: { update: { agentsLaunched?: boolean } }) => {
      if (a.update.agentsLaunched) on = true
      return { agentsLaunched: on }
    })
    executeRaw.mockImplementation(async () => {
      // an agency is created while the backfill runs
      expect(await defaultFeaturesForNewAgency(['tool:lsa'])).toEqual(['tool:lsa', ...FIVE])
      return 0
    })
    await launchAgents()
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
