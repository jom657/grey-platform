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

const LAUNCH_KEYS = ['tool:agents']

beforeEach(() => {
  jest.resetAllMocks()
})

describe('launchAgents', () => {
  it('sets the switch before the backfill, then backfills only tool:agents in one statement', async () => {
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
    expect(params[0]).toEqual(LAUNCH_KEYS)
  })

  it('an agency created in the backfill window gets the key: the switch is already on', async () => {
    let on = false
    settingsUpsert.mockImplementation(async (a: { update: { agentsLaunched?: boolean } }) => {
      if (a.update.agentsLaunched) on = true
      return { agentsLaunched: on }
    })
    executeRaw.mockImplementation(async () => {
      // an agency is created while the backfill runs
      expect(await defaultFeaturesForNewAgency(['tool:lsa'])).toEqual(['tool:lsa', ...LAUNCH_KEYS])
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
  it('adds only tool:agents after launch', async () => {
    settingsUpsert.mockResolvedValue({ agentsLaunched: true })
    const r = await defaultFeaturesForNewAgency(['tool:lsa'])
    expect(r).toEqual(['tool:lsa', ...LAUNCH_KEYS])
  })
})

describe('agentsLaunched', () => {
  it('reads the switch', async () => {
    settingsUpsert.mockResolvedValue({ agentsLaunched: true })
    expect(await agentsLaunched()).toBe(true)
  })
})
