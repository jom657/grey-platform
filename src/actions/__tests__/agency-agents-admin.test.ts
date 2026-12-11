const revalidatePath = jest.fn()
jest.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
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

import { setAgencyAgentDataCap, setAgencyAgentImageCap, setAgencyAgentRunCap, setAgentsLaunched } from '../agency-agents-admin'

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

describe('setAgencyAgentRunCap, two agencies', () => {
  it('updates only the agency it was given and refuses an unknown one', async () => {
    as('ADMIN')
    agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === 'a2' ? { id: 'a2' } : null))
    expect(await setAgencyAgentRunCap('a2', 7)).toEqual({ ok: true })
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: 'a2' }, data: { agentMonthlyRunCap: 7 } })
    expect(await setAgencyAgentRunCap('a1', 7)).toEqual({ error: 'Agency not found' })
    expect(agencyUpdate).toHaveBeenCalledTimes(1)
  })
})

describe('setAgencyAgentImageCap', () => {
  it.each([null, 'MEMBER', 'CLIENT', 'AGENCY'])('refuses %s', async (role) => {
    as(role)
    expect(await setAgencyAgentImageCap('a1', 5)).toEqual({ error: 'Forbidden' })
    expect(agencyUpdate).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })
  it.each([-1, 1.5, 100001, NaN, Infinity])('rejects %p', async (cap) => {
    as('MANAGER')
    expect(await setAgencyAgentImageCap('a1', cap)).toHaveProperty('error')
    expect(agencyUpdate).not.toHaveBeenCalled()
  })
  it.each(['ADMIN', 'MANAGER'])('%s can save 0, 100000 and null (use default)', async (role) => {
    as(role)
    for (const cap of [0, 100000, null]) expect(await setAgencyAgentImageCap('a1', cap)).toEqual({ ok: true })
    expect(agencyUpdate.mock.calls.map((c) => c[0].data.agentMonthlyImageCap)).toEqual([0, 100000, null])
  })
  it('updates only the agency it was given (two agencies) and refuses an unknown one', async () => {
    as('MANAGER')
    agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === 'a2' ? { id: 'a2' } : null))
    expect(await setAgencyAgentImageCap('a2', 7)).toEqual({ ok: true })
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: 'a2' }, data: { agentMonthlyImageCap: 7 } })
    expect(await setAgencyAgentImageCap('a1', 7)).toEqual({ error: 'Agency not found' })
    expect(agencyUpdate).toHaveBeenCalledTimes(1)
  })
  it('revalidates the portal agents page and the agency admin pages', async () => {
    as('ADMIN')
    await setAgencyAgentImageCap('a2', 3)
    const paths = revalidatePath.mock.calls.map((c) => c[0])
    expect(paths).toEqual(expect.arrayContaining(['/portal/agents', '/admin/agencies', '/admin/agencies/a2']))
  })
})

describe('setAgencyAgentDataCap', () => {
  it.each([null, 'MEMBER', 'CLIENT', 'AGENCY'])('refuses %s', async (role) => {
    as(role)
    expect(await setAgencyAgentDataCap('a1', 5)).toEqual({ error: 'Forbidden' })
    expect(agencyUpdate).not.toHaveBeenCalled()
  })
  it.each([-1, 1000.01, 1.234, NaN, Infinity])('refuses %p', async (cap) => {
    as('MANAGER')
    expect(await setAgencyAgentDataCap('a1', cap)).toHaveProperty('error')
    expect(agencyUpdate).not.toHaveBeenCalled()
  })
  it('accepts 0, 12.5, 1000 and null', async () => {
    as('ADMIN')
    for (const cap of [0, 12.5, 1000, null]) expect(await setAgencyAgentDataCap('a1', cap)).toEqual({ ok: true })
    expect(agencyUpdate.mock.calls.map((c) => c[0].data.agentMonthlyDataCapUsd)).toEqual([0, 12.5, 1000, null])
  })
  it('updates only the agency it was given (two agencies) and refuses an unknown one', async () => {
    as('MANAGER')
    agencyFind.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === 'a2' ? { id: 'a2' } : null))
    expect(await setAgencyAgentDataCap('a2', 7)).toEqual({ ok: true })
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: 'a2' }, data: { agentMonthlyDataCapUsd: 7 } })
    expect(await setAgencyAgentDataCap('a1', 7)).toEqual({ error: 'Agency not found' })
    expect(agencyUpdate).toHaveBeenCalledTimes(1)
  })
})
