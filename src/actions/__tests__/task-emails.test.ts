/**
 * @jest-environment node
 */

// Mock heavy server-side deps so the pure helper can be imported in Jest.
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/email', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/markdown', () => ({
  renderMarkdownToHtml: jest.fn((s: string) => s),
  renderMarkdownToPlainText: jest.fn((s: string) => s),
}))
jest.mock('@/lib/email-templates/task-email/task-email', () => ({
  TaskEmailTemplate: jest.fn(),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('@react-email/components', () => ({ render: jest.fn() }))

import { __testHooks } from '../task-emails'

describe('resolveCcList', () => {
  it('returns the provided list when sendCopyToSender is false', () => {
    expect(__testHooks.resolveCcList(['a@x.com', 'b@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
      'b@x.com',
    ])
  })

  it('appends the sender when sendCopyToSender is true', () => {
    expect(__testHooks.resolveCcList(['a@x.com'], 'me@x.com', true)).toEqual([
      'a@x.com',
      'me@x.com',
    ])
  })

  it('deduplicates (case-insensitive) when sender is already in the cc list', () => {
    expect(__testHooks.resolveCcList(['Me@x.com', 'a@x.com'], 'me@x.com', true)).toEqual([
      'Me@x.com',
      'a@x.com',
    ])
  })

  it('drops empty / whitespace entries', () => {
    expect(__testHooks.resolveCcList(['  ', '', 'a@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
    ])
  })
})
