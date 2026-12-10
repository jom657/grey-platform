import { actionButtons, actionChip, applyEdit, editValues, fromLocalInput, toLocalInput } from '../action-state'

const view = (over: Partial<Parameters<typeof actionButtons>[0]> = {}) => ({
  status: 'PENDING' as const,
  actionKind: 'gbp_post' as const,
  canCancel: false,
  ...over,
})

describe('actionButtons', () => {
  it('PENDING shows approve, edit, dismiss', () => {
    expect(actionButtons(view(), true)).toEqual({ approve: true, edit: true, dismiss: true, cancel: false, approveLabel: 'Approve' })
  })

  it('FAILED says Approve again', () => {
    expect(actionButtons(view({ status: 'FAILED' }), true)).toEqual({
      approve: true,
      edit: true,
      dismiss: true,
      cancel: false,
      approveLabel: 'Approve again',
    })
  })

  it('DONE shows cancel only when canCancel', () => {
    expect(actionButtons(view({ status: 'DONE' }), true)).toMatchObject({ approve: false, edit: false, dismiss: false, cancel: false })
    expect(actionButtons(view({ status: 'DONE', canCancel: true }), true)).toMatchObject({ approve: false, edit: false, dismiss: false, cancel: true })
  })

  it('read-only viewer gets no enabled buttons', () => {
    for (const status of ['PENDING', 'FAILED', 'DONE', 'RUNNING', 'DISMISSED'] as const) {
      const b = actionButtons(view({ status, canCancel: true }), false)
      expect([status, b.approve, b.edit, b.dismiss, b.cancel]).toEqual([status, false, false, false, false])
    }
  })

  it('RUNNING and DISMISSED offer nothing', () => {
    for (const status of ['RUNNING', 'DISMISSED'] as const) {
      expect(actionButtons(view({ status, canCancel: true }), true)).toMatchObject({ approve: false, edit: false, dismiss: false, cancel: false })
    }
  })

  it('a kind with no edit fields has no Edit', () => {
    expect(actionButtons(view({ actionKind: 'seo_fix' }), true)).toMatchObject({ approve: true, edit: false, dismiss: true })
  })
})

describe('actionChip', () => {
  it('names each status with its tone', () => {
    expect(actionChip('PENDING')).toEqual({ label: 'Waiting for approval', tone: 'warn' })
    expect(actionChip('RUNNING')).toEqual({ label: 'Running', tone: 'info' })
    expect(actionChip('DONE')).toEqual({ label: 'Done', tone: 'good' })
    expect(actionChip('FAILED')).toEqual({ label: 'Failed', tone: 'bad' })
    expect(actionChip('DISMISSED')).toEqual({ label: 'Dismissed', tone: 'muted' })
  })
})

describe('edit values', () => {
  it('round-trips a local date and time to the same instant', () => {
    const iso = '2026-12-20T09:30:00.000Z'
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso)
    expect(fromLocalInput('')).toBeNull()
    expect(toLocalInput('not a date')).toBe('')
  })

  it('keeps fields it does not edit (the image) and drops cleared optional fields', () => {
    const payload = { body: 'Hi', ctaType: 'BOOK', ctaUrl: 'https://a.test', imageFile: 'p.png', scheduledFor: '2026-12-20T09:30:00.000Z' }
    const values = editValues('gbp_post', payload)
    expect(values.body).toBe('Hi')
    expect(values.ctaType).toBe('BOOK')
    const next = applyEdit('gbp_post', payload, { ...values, body: 'Hello', ctaType: '', ctaUrl: '', scheduledFor: '' })
    expect(next).toEqual({ body: 'Hello', imageFile: 'p.png' })
  })

  it('edits channels as a list', () => {
    const payload = { text: 'Hi', channels: ['facebook'] }
    const values = editValues('social_post', payload)
    expect(values.channels).toEqual(['facebook'])
    expect(applyEdit('social_post', payload, { ...values, channels: ['facebook', 'x'] })).toEqual({ text: 'Hi', channels: ['facebook', 'x'] })
  })
})
