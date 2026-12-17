const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (a: unknown) => findUnique(a) } } }))

import { agentAvailable, loadAgentAvailable } from '../enabled'
import { AGENTS_FEATURE } from '../features'

const on = { kind: 'WHITE_LABEL', features: [AGENTS_FEATURE] }
const off = { kind: 'WHITE_LABEL', features: ['tool:gbp'] }
const house = { kind: 'HOUSE', features: [] }

describe('agentAvailable', () => {
  it('an agency has the agent only with its switch on', () => {
    expect(agentAvailable(on, 'agency')).toBe(true)
    expect(agentAvailable(off, 'agency')).toBe(false)
  })

  it('the old per-agent keys switch nothing on or off', () => {
    const old = ['agent:seo', 'agent:content', 'agent:ads']
    expect(agentAvailable({ kind: 'WHITE_LABEL', features: old }, 'agency')).toBe(false)
    expect(agentAvailable({ kind: 'WHITE_LABEL', features: [AGENTS_FEATURE, ...old] }, 'agency')).toBe(true)
  })

  it('the house agency always has it', () => {
    expect(agentAvailable(house, 'agency')).toBe(true)
  })

  it('our team always has it, with the switch off too', () => {
    for (const agency of [on, off, house]) expect(agentAvailable(agency, 'team')).toBe(true)
  })
})

describe('loadAgentAvailable', () => {
  it('reads the agency by id and follows the viewer', async () => {
    findUnique.mockResolvedValue(off)
    expect(await loadAgentAvailable('agA', 'agency')).toBe(false)
    expect(await loadAgentAvailable('agA', 'team')).toBe(true)
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'agA' }, select: { kind: true, features: true } })
  })

  it('an unknown agency gives false, for our team too', async () => {
    findUnique.mockResolvedValue(null)
    expect(await loadAgentAvailable('nope', 'agency')).toBe(false)
    expect(await loadAgentAvailable('nope', 'team')).toBe(false)
  })
})
