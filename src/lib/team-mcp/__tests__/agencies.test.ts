/**
 * @jest-environment node
 */
const findUnique = jest.fn();
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => findUnique(...a) } } }))
import { readAgencyForTeam } from '../agencies'

describe('readAgencyForTeam', () => {
  it('selects no token, hash or connection field and returns a boolean link flag', async () => {
    findUnique.mockResolvedValue({
      id: 'A', name: 'A', brandName: 'B', reportEmail: null, replyToEmail: null, features: [], agentPlaybook: null,
      intakeLink: { id: 'l1', tokenHash: 'SECRET' },
    })
    const view = await readAgencyForTeam('A')
    const select = findUnique.mock.calls[0][0].select
    expect(Object.keys(select).sort()).toEqual(['agentPlaybook', 'brandName', 'features', 'id', 'intakeLink', 'name', 'replyToEmail', 'reportEmail'])
    expect(select.intakeLink).toEqual({ select: { id: true } })
    expect(typeof view?.hasStartFormLink).toBe('boolean')
    expect(JSON.stringify(view)).not.toContain('SECRET')
  })
  it('no link row is false, and a missing agency is null', async () => {
    findUnique.mockResolvedValue({ id: 'A', name: 'A', brandName: 'B', reportEmail: null, replyToEmail: null, features: [], agentPlaybook: null, intakeLink: null })
    expect((await readAgencyForTeam('A'))?.hasStartFormLink).toBe(false)
    findUnique.mockResolvedValue(null)
    expect(await readAgencyForTeam('A')).toBeNull()
  })
  it('shows the playbook updatedAt as playbookUpdatedAt, and "none" when there is no stamp', async () => {
    const base = { id: 'A', name: 'A', brandName: 'B', reportEmail: null, replyToEmail: null, features: [], intakeLink: null }
    findUnique.mockResolvedValue({ ...base, agentPlaybook: { rules: 'R', updatedAt: '2026-12-01T00:00:00.000Z' } })
    expect((await readAgencyForTeam('A'))?.playbookUpdatedAt).toBe('2026-12-01T00:00:00.000Z')
    findUnique.mockResolvedValue({ ...base, agentPlaybook: { rules: 'R' } })
    expect((await readAgencyForTeam('A'))?.playbookUpdatedAt).toBe('none')
    findUnique.mockResolvedValue({ ...base, agentPlaybook: null })
    expect((await readAgencyForTeam('A'))?.playbookUpdatedAt).toBe('none')
  })
})
