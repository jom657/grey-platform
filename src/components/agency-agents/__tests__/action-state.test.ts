import {
  TIME_INCOMPLETE,
  actionButtons,
  actionChip,
  applyEdit,
  editGuard,
  editValues,
  fromLocalInput,
  initialProfileTicks,
  profileApproveOptions,
  shownProfileTicks,
  timeInputState,
  toLocalInput,
  wordDiff,
} from '../action-state'

const view = (over: Partial<Parameters<typeof actionButtons>[0]> = {}) => ({
  status: 'PENDING' as const,
  actionKind: 'gbp_post' as const,
  canCancel: false,
  byAccountTeam: false,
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

  it("our team's finished work has no buttons for the agency, whatever else the card says", () => {
    for (const status of ['DONE', 'PENDING', 'FAILED'] as const) {
      const b = actionButtons(view({ status, canCancel: true, byAccountTeam: true }), true)
      expect([status, b.approve, b.edit, b.dismiss, b.cancel]).toEqual([status, false, false, false, false])
    }
  })
})

describe('actionChip', () => {
  it('names each status with its tone', () => {
    const chip = (status: Parameters<typeof actionChip>[0]['status']) => actionChip({ status, byAccountTeam: false })
    expect(chip('PENDING')).toEqual({ label: 'Waiting for approval', tone: 'warn' })
    expect(chip('RUNNING')).toEqual({ label: 'Running', tone: 'info' })
    expect(chip('DONE')).toEqual({ label: 'Done', tone: 'good' })
    expect(chip('FAILED')).toEqual({ label: 'Failed', tone: 'bad' })
    expect(chip('DISMISSED')).toEqual({ label: 'Dismissed', tone: 'muted' })
  })

  it("says who did our team's finished work", () => {
    expect(actionChip({ status: 'DONE', byAccountTeam: true })).toEqual({ label: 'Done by your account team', tone: 'good' })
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

describe('time field: empty against invalid (ruling: a half-typed time never becomes "now")', () => {
  const NOW = new Date('2026-12-10T12:00:00Z')
  const LATER = '2026-12-20T09:30:00.000Z'
  const stored = { body: 'Hi', scheduledFor: LATER }

  it('tells empty, invalid and valid apart', () => {
    expect(timeInputState('', false)).toBe('empty')
    // A half-filled datetime-local reads "" with validity.badInput set.
    expect(timeInputState('', true)).toBe('invalid')
    expect(timeInputState('not a time', false)).toBe('invalid')
    expect(timeInputState(toLocalInput(LATER), false)).toBe('valid')
  })

  it('empty means no scheduledFor, and Save is allowed', () => {
    const g = editGuard('gbp_post', stored, { ...editValues('gbp_post', stored), scheduledFor: '' }, {}, NOW)
    expect(g.payload).not.toHaveProperty('scheduledFor')
    expect(g).toMatchObject({ canSave: true, postsOnApproval: true, error: null, fieldErrors: {} })
  })

  it('a partly typed time blocks Save with a field error and keeps nothing changed', () => {
    const g = editGuard('gbp_post', stored, { ...editValues('gbp_post', stored), scheduledFor: '' }, { scheduledFor: true }, NOW)
    expect(g.canSave).toBe(false)
    expect(g.fieldErrors).toEqual({ scheduledFor: TIME_INCOMPLETE })
    expect(TIME_INCOMPLETE).toBe('Finish the date and time, or clear it.')
    expect(g.postsOnApproval).toBe(false)
  })

  it('a non-empty value that is not a time blocks Save and is never dropped', () => {
    const values = { ...editValues('gbp_post', stored), scheduledFor: '2026-12-20T' }
    expect(applyEdit('gbp_post', stored, values).scheduledFor).toBe('2026-12-20T')
    const g = editGuard('gbp_post', stored, values, {}, NOW)
    expect(g.canSave).toBe(false)
    expect(g.fieldErrors.scheduledFor).toBe(TIME_INCOMPLETE)
  })

  it('a valid value is kept (as ISO), and an unchanged one keeps the stored value with its seconds', () => {
    const exact = { body: 'Hi', scheduledFor: '2026-12-20T09:30:37.123Z' }
    const unchanged = editGuard('gbp_post', exact, { ...editValues('gbp_post', exact), body: 'Hello' }, {}, NOW)
    expect(unchanged).toMatchObject({ canSave: true, postsOnApproval: false })
    expect(unchanged.payload.scheduledFor).toBe('2026-12-20T09:30:37.123Z')
    const moved = toLocalInput('2026-12-21T10:00:00.000Z')
    const changed = editGuard('gbp_post', exact, { ...editValues('gbp_post', exact), scheduledFor: moved }, {}, NOW)
    expect(changed.canSave).toBe(true)
    expect(changed.payload.scheduledFor).toBe('2026-12-21T10:00:00.000Z')
  })

  it('a stored time the input cannot show is reported, not silently dropped', () => {
    const odd = { body: 'Hi', scheduledFor: 'sometime' }
    const values = editValues('gbp_post', odd)
    expect(values.scheduledFor).toBe('sometime')
    const g = editGuard('gbp_post', odd, values, {}, NOW)
    expect(g.canSave).toBe(false)
    expect(g.payload.scheduledFor).toBe('sometime')
  })

  it('the payload rules still apply to a full time (schedule window)', () => {
    const past = toLocalInput('2026-12-10T11:00:00.000Z')
    const g = editGuard('gbp_post', stored, { ...editValues('gbp_post', stored), scheduledFor: past }, {}, NOW)
    expect(g.canSave).toBe(false)
    expect(g.error).toBe('The scheduled time has passed. Edit the time or clear it.')
  })
})

describe('Business Profile update approve body', () => {
  const ALL = ['description', 'categories', 'regularHours', 'specialHours', 'services'] as const

  it('profile update approve needs a ticked field', () => {
    expect(profileApproveOptions([], ALL)).toEqual({ approval: { fields: [] }, ready: false })
    expect(profileApproveOptions(['services', 'description'], ALL)).toEqual({ approval: { fields: ['description', 'services'] }, ready: true })
    // Ticking categories is the confirmation.
    expect(profileApproveOptions(['categories'], ALL)).toEqual({ approval: { fields: ['categories'], confirmCategoryChange: true }, ready: true })
  })

  it('a tick on a field an edit took out is neither shown nor sent', () => {
    // Ticked when the card opened: description and services. The edit then dropped services.
    expect(shownProfileTicks(['description', 'services'], ['description'])).toEqual(['description'])
    expect(profileApproveOptions(['description', 'services'], ['description'])).toEqual({ approval: { fields: ['description'] }, ready: true })
    // Only the dropped field was ticked: Approve waits for a tick that's on the card.
    expect(profileApproveOptions(['services'], ['description', 'categories'])).toEqual({ approval: { fields: [] }, ready: false })
  })

  it('categories start unticked', () => {
    expect(initialProfileTicks(['description', 'categories', 'services'])).toEqual(['description', 'services'])
    expect(initialProfileTicks(['categories'])).toEqual([])
  })

  it('profile update has Edit (description and reason)', () => {
    expect(actionButtons({ status: 'PENDING', actionKind: 'gbp_profile_update', canCancel: false, byAccountTeam: false }, true)).toMatchObject({ approve: true, edit: true })
  })

  it('wordDiff marks the words that changed on each side', () => {
    const d = wordDiff('We fix roofs fast', 'We repair roofs fast and well')
    expect(d.before.filter((p) => p.changed).map((p) => p.text.trim())).toEqual(['fix'])
    expect(d.after.filter((p) => p.changed).map((p) => p.text.trim())).toEqual(['repair', 'and', 'well'])
    // The parts put back together are the texts as written.
    expect(d.before.map((p) => p.text).join('')).toBe('We fix roofs fast')
    expect(d.after.map((p) => p.text).join('')).toBe('We repair roofs fast and well')
    expect(wordDiff('', 'New').after).toEqual([{ text: 'New', changed: true }])
  })
})
