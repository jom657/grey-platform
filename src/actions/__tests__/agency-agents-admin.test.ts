jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
const authMock = jest.fn()
jest.mock('@/lib/auth', () => ({ auth: () => authMock() }))
const userFind = jest.fn()
const agencyFind = jest.fn()
const agencyUpdate = jest.fn()
const settingsUpsert = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    user: { findUnique: (...a: unknown[]) => userFind(...a) },
    agency: { findUnique: (...a: unknown[]) => agencyFind(...a), update: (...a: unknown[]) => agencyUpdate(...a) },
    systemSettings: { upsert: (...a: unknown[]) => settingsUpsert(...a) },
  },
}))
const launchAgents = jest.fn()
jest.mock('@/lib/agency-agents/launch', () => ({ launchAgents: () => launchAgents() }))

import { setAgencyAgentRunCap, setAgentsLaunched } from '../agency-agents-admin'

function as(role: string | null) {
  authMock.mockResolvedValue(role ? { user: { id: 'u1' } } : null)
  userFind.mockResolvedValue(role ? { role } : null)
}

beforeEach(() => {
  jest.resetAllMocks()
  agencyFind.mockResolvedValue({ id: 'a1' })
  launchAgents.mockResolvedValue({ agencies: 1 })
})

describe('setAgentsLaunched', () => {
  it.each([null, 'MANAGER', 'MEMBER', 'CLIENT'])('refuses %s', async (role) => {
    as(role)
    expect(await setAgentsLaunched(true)).toEqual({ error: 'Forbidden' })
    expect(launchAgents).not.toHaveBeenCalled()
  })
  it('ADMIN on launches; off only clears the switch', async () => {
    as('ADMIN')
    expect(await setAgentsLaunched(true)).toEqual({ ok: true })
    expect(launchAgents).toHaveBeenCalledTimes(1)
    expect(await setAgentsLaunched(false)).toEqual({ ok: true })
    expect(launchAgents).toHaveBeenCalledTimes(1)
    expect(settingsUpsert).toHaveBeenCalledWith(expect.objectContaining({ update: { agentsLaunched: false } }))
  })
})

describe('setAgencyAgentRunCap', () => {
  it.each([null, 'MEMBER', 'CLIENT'])('refuses %s', async (role) => {
    as(role)
    expect(await setAgencyAgentRunCap('a1', 5)).toEqual({ error: 'Forbidden' })
    expect(agencyUpdate).not.toHaveBeenCalled()
  })
  it.each([-1, 1.5, 100001])('rejects %s', async (cap) => {
    as('MANAGER')
    expect(await setAgencyAgentRunCap('a1', cap)).toHaveProperty('error')
    expect(agencyUpdate).not.toHaveBeenCalled()
  })
  it('saves 0, a number, and null', async () => {
    as('MANAGER')
    for (const cap of [0, 100000, null]) expect(await setAgencyAgentRunCap('a1', cap)).toEqual({ ok: true })
    expect(agencyUpdate.mock.calls.map((c) => c[0].data.agentMonthlyRunCap)).toEqual([0, 100000, null])
  })
})
