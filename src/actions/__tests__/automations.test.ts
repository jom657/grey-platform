const updateMention = jest.fn()
const upsertEnrollment = jest.fn()

jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: async () => true,
}));
jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u1' }) }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
// Cut the heavy executor import chain that automations.ts pulls in via the scheduler.
jest.mock('@/lib/agents/skills/scheduler', () => ({ computeNextRun: () => new Date(), isValidCronExpr: () => true }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    forumMention: { update: (...a: unknown[]) => updateMention(...a) },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: (...a: unknown[]) => upsertEnrollment(...a) },
  },
}))

import { setMentionStatus, setAutomationClientEnrollment, setClientWhatsappDigest } from '../automations'

beforeEach(() => jest.clearAllMocks())

it('setMentionStatus ENGAGED stamps respondedAt', async () => {
  updateMention.mockResolvedValue({ id: 'm1', status: 'ENGAGED' })
  await setMentionStatus('m1', 'ENGAGED')
  const arg = updateMention.mock.calls[0][0]
  expect(arg.where).toEqual({ id: 'm1' })
  expect(arg.data.status).toBe('ENGAGED')
  expect(arg.data.respondedAt).toBeInstanceOf(Date)
})

it('setMentionStatus DISMISSED does not stamp respondedAt', async () => {
  updateMention.mockResolvedValue({ id: 'm1', status: 'DISMISSED' })
  await setMentionStatus('m1', 'DISMISSED')
  expect(updateMention.mock.calls[0][0].data.respondedAt).toBeUndefined()
})

it('setAutomationClientEnrollment upserts the join row', async () => {
  upsertEnrollment.mockResolvedValue({ id: 'e1' })
  const { default: prisma } = await import('@/lib/prisma')
  ;(prisma.automation.findUnique as jest.Mock).mockResolvedValue({ id: 'a1', key: 'blog-social' })
  await setAutomationClientEnrollment('a1', 'c1', true)
  const arg = upsertEnrollment.mock.calls[0][0]
  expect(arg.where).toEqual({ automationId_clientAccountId: { automationId: 'a1', clientAccountId: 'c1' } })
  expect(arg.create).toMatchObject({ automationId: 'a1', clientAccountId: 'c1', enabled: true })
  expect(arg.update).toEqual({ enabled: true })
})

it('setClientWhatsappDigest upserts whatsappDigest without enrolling', async () => {
  upsertEnrollment.mockResolvedValue({ id: 'e1' })
  await setClientWhatsappDigest('a1', 'c1', true)
  const arg = upsertEnrollment.mock.calls[0][0]
  expect(arg.where).toEqual({ automationId_clientAccountId: { automationId: 'a1', clientAccountId: 'c1' } })
  // Turning WA on must not silently enroll the client in the scan.
  expect(arg.create).toMatchObject({ whatsappDigest: true, enabled: false })
  expect(arg.update).toEqual({ whatsappDigest: true })
})
