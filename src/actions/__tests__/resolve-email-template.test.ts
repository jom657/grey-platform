/**
 * @jest-environment node
 */
import { resolveTaskEmailTemplateSynthetic } from '../email-templates'

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    emailTemplate: { findUnique: jest.fn() },
  },
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => ({ user: { id: 'u1' } })) }))

import prisma from '@/lib/prisma'
const findUniqueMock = prisma.emailTemplate.findUnique as jest.Mock

describe('resolveTaskEmailTemplateSynthetic', () => {
  beforeEach(() => findUniqueMock.mockReset())

  it('substitutes synthetic example values into the template', async () => {
    findUniqueMock.mockResolvedValue({
      id: 't1',
      subject: 'Your {{task_title}} is live!',
      bodyMarkdown: 'Hi {{client_first_name}}, we shipped {{task_title}}.',
      enabled: true,
    })
    const got = await resolveTaskEmailTemplateSynthetic('t1')
    expect(got.subject).toBe('Your Sample task is live!')
    expect(got.body).toBe('Hi Sam, we shipped Sample task.')
  })

  it('throws when the template does not exist', async () => {
    findUniqueMock.mockResolvedValue(null)
    await expect(resolveTaskEmailTemplateSynthetic('missing')).rejects.toThrow(
      'Template not found',
    )
  })
})
