/**
 * @jest-environment node
 */
const agency = { findFirst: jest.fn(), create: jest.fn() }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency } }))
const queueAgencyDriveFolder = jest.fn()
jest.mock('@/lib/agencies/drive-folders', () => ({ queueAgencyDriveFolder: (...a: unknown[]) => queueAgencyDriveFolder(...a) }))
jest.mock('@/lib/agency-agents/launch', () => ({ defaultFeaturesForNewAgency: jest.fn(async (b: string[]) => [...b, 'launch:x']) }))

import { createAgencyRecord } from '../create'
import { defaultFeaturesForNewAgency } from '@/lib/agency-agents/launch'
import { DEFAULT_AGENCY_FEATURES } from '../constants'

beforeEach(() => {
  jest.resetAllMocks()
  ;(defaultFeaturesForNewAgency as jest.Mock).mockImplementation(async (b: string[]) => [...b, 'launch:x'])
  agency.findFirst.mockResolvedValue(null)
  agency.create.mockResolvedValue({ id: 'a1' })
})

describe('createAgencyRecord', () => {
  it('trims, makes a WHITE_LABEL agency with the default features, queues the Drive folder and sets no reply-to', async () => {
    const r = await createAgencyRecord({ name: '  Kogan LLC ', brandName: ' Kogan ', reportEmail: ' r@k.com ' })
    expect(r).toEqual({ ok: true, id: 'a1' })
    const data = agency.create.mock.calls[0][0].data
    expect(data).toEqual({
      name: 'Kogan LLC',
      brandName: 'Kogan',
      reportEmail: 'r@k.com',
      kind: 'WHITE_LABEL',
      features: [...DEFAULT_AGENCY_FEATURES, 'launch:x'],
    })
    expect(data).not.toHaveProperty('replyToEmail')
    expect(queueAgencyDriveFolder).toHaveBeenCalledWith('a1')
  })
  it('uses the name as the brand name and null report email when omitted', async () => {
    await createAgencyRecord({ name: 'Kogan' })
    expect(agency.create.mock.calls[0][0].data).toMatchObject({ brandName: 'Kogan', reportEmail: null })
  })
  it('refuses a blank name', async () => {
    expect(await createAgencyRecord({ name: '  ' })).toEqual({ ok: false, error: 'Agency name is required' })
    expect(agency.create).not.toHaveBeenCalled()
  })
  it('refuses a name that exists in any case, after trimming', async () => {
    agency.findFirst.mockResolvedValue({ id: 'x' })
    expect(await createAgencyRecord({ name: ' redux ' })).toEqual({ ok: false, error: 'An agency with that name already exists' })
    expect(agency.findFirst.mock.calls[0][0].where).toEqual({ name: { equals: 'redux', mode: 'insensitive' } })
    expect(agency.create).not.toHaveBeenCalled()
  })
  it('gives the same text for a P2002', async () => {
    agency.create.mockRejectedValue(Object.assign(new Error('x'), { code: 'P2002' }))
    expect(await createAgencyRecord({ name: 'Kogan' })).toEqual({ ok: false, error: 'An agency with that name already exists' })
  })
  it('rethrows other errors', async () => {
    agency.create.mockRejectedValue(new Error('boom'))
    await expect(createAgencyRecord({ name: 'Kogan' })).rejects.toThrow('boom')
  })
})
