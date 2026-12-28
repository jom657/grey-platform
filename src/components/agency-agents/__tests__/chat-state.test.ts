import {
  RUN_POLL_MS,
  activeReply,
  applyChatEvent,
  cardRights,
  chatTag,
  composerState,
  fileSizeLabel,
  isTeamOnly,
  kindLabel,
  newLiveRun,
  replyPlaceholder,
  shouldReload,
  type LiveRun,
} from '../chat-state'
import type { ChatEvent } from '@/lib/agency-agents/chat-events'

function run(events: ChatEvent[], start: LiveRun = newLiveRun('m1')): LiveRun {
  return events.reduce(applyChatEvent, start)
}

describe('applyChatEvent', () => {
  it('starts empty and not ended', () => {
    const r = newLiveRun('m1')
    expect(r).toEqual({ messageId: 'm1', statusLine: null, text: '', ended: null, error: null })
    expect(shouldReload(r)).toBe(false)
  })

  it('appends text events in order', () => {
    const r = run([
      { type: 'text', text: 'Hello' },
      { type: 'text', text: ', ' },
      { type: 'text', text: 'world' },
    ])
    expect(r.text).toBe('Hello, world')
    expect(shouldReload(r)).toBe(false)
  })

  it('sets the status line', () => {
    const r = run([{ type: 'status', text: 'Checking rankings…' }])
    expect(r.statusLine).toBe('Checking rankings…')
  })

  it('a longer snapshot replaces shorter live text', () => {
    const r = run([
      { type: 'text', text: 'Hel' },
      { type: 'snapshot', status: 'RUNNING', content: 'Hello there' },
    ])
    expect(r.text).toBe('Hello there')
  })

  it('a shorter snapshot never shortens the live text', () => {
    const r = run([
      { type: 'text', text: 'Hello there' },
      { type: 'snapshot', status: 'RUNNING', content: 'Hel' },
    ])
    expect(r.text).toBe('Hello there')
    expect(r.ended).toBeNull()
  })

  it('done sets ended and the reply id, and asks for a reload', () => {
    const r = run([{ type: 'text', text: 'Hi' }, { type: 'done', messageId: 'm2' }])
    expect(r.ended).toBe('done')
    expect(r.messageId).toBe('m2')
    expect(shouldReload(r)).toBe(true)
  })

  it('error sets ended with the public message', () => {
    const r = run([{ type: 'error', message: 'Stopped.' }])
    expect(r.ended).toBe('error')
    expect(r.error).toBe('Stopped.')
    expect(shouldReload(r)).toBe(true)
  })

  it('a snapshot of a reply that already finished ends the run (its done went out before the stream opened)', () => {
    expect(run([{ type: 'snapshot', status: 'DONE', content: 'All done' }]).ended).toBe('done')
    expect(run([{ type: 'snapshot', status: 'FAILED', content: '' }]).ended).toBe('error')
    expect(run([{ type: 'snapshot', status: 'STOPPED', content: '' }]).ended).toBe('error')
    expect(run([{ type: 'snapshot', status: 'QUEUED', content: '' }]).ended).toBeNull()
  })

  it('ignores events after the run ended', () => {
    const ended = run([{ type: 'done', messageId: 'm1' }])
    const after = applyChatEvent(ended, { type: 'error', message: 'late' })
    expect(after.ended).toBe('done')
    expect(after.error).toBeNull()
  })
})

describe('fileSizeLabel', () => {
  it('formats bytes, KB and MB', () => {
    expect(fileSizeLabel(3482)).toBe('3.4 KB')
    expect(fileSizeLabel(512)).toBe('512 B')
    expect(fileSizeLabel(0)).toBe('0 B')
    expect(fileSizeLabel(2.5 * 1024 * 1024)).toBe('2.5 MB')
  })
})

describe('kindLabel', () => {
  it('turns a deliverable kind into words', () => {
    expect(kindLabel('AD_COPY')).toBe('Ad copy')
    expect(kindLabel('BLOG_POST')).toBe('Blog post')
    expect(kindLabel('PAGE')).toBe('Page')
    expect(kindLabel('')).toBe('')
  })
})

describe('activeReply', () => {
  const msg = (id: string, role: 'USER' | 'ASSISTANT', status: string | null) => ({ id, role, status })

  it('returns the queued or running assistant reply while the chat says a run is live', () => {
    const view = { running: true, messages: [msg('u1', 'USER', null), msg('a1', 'ASSISTANT', 'RUNNING')] }
    expect(activeReply(view)?.id).toBe('a1')
    expect(activeReply({ running: true, messages: [msg('a2', 'ASSISTANT', 'QUEUED')] })?.id).toBe('a2')
  })

  it('returns null once the reply ended (done, failed or stopped)', () => {
    for (const status of ['DONE', 'FAILED', 'STOPPED']) {
      expect(activeReply({ running: false, messages: [msg('a1', 'ASSISTANT', status)] })).toBeNull()
    }
  })

  it('returns null when the chat is not running even if a row still reads RUNNING', () => {
    expect(activeReply({ running: false, messages: [msg('a1', 'ASSISTANT', 'RUNNING')] })).toBeNull()
  })

  it('ignores user messages', () => {
    expect(activeReply({ running: true, messages: [msg('u1', 'USER', 'RUNNING')] })).toBeNull()
  })
})

describe('RUN_POLL_MS', () => {
  it('polls a live run about every 12 seconds', () => {
    expect(RUN_POLL_MS).toBe(12_000)
  })
})

describe('isTeamOnly', () => {
  it("is true only for our team's own work; a missing level is not it", () => {
    expect([isTeamOnly('TEAM'), isTeamOnly('AGENCY'), isTeamOnly(undefined)]).toEqual([true, false, false])
  })
})

describe('replyPlaceholder', () => {
  it('a queued reply waits its turn, a running one works', () => {
    expect(replyPlaceholder('QUEUED')).toBe('Waiting its turn…')
    expect(replyPlaceholder('RUNNING')).toBe('Working…')
  })
})

describe('chatTag', () => {
  it("tags each chat for our team, and never for an agency user", () => {
    expect(chatTag('team', 'TEAM')).toBe('Team only')
    expect(chatTag('team', 'AGENCY')).toBe('Agency')
    expect(chatTag('agency', 'AGENCY')).toBeNull()
    expect(chatTag('agency', 'TEAM')).toBeNull()
    expect(chatTag('agency', undefined)).toBeNull()
    expect(chatTag('team', undefined)).toBeNull()
  })
})

describe('composerState', () => {
  const agency = { viewer: 'agency' as const, canWrite: true }
  const manager = { viewer: 'team' as const, canWrite: true }
  const member = { viewer: 'team' as const, canWrite: false }
  const TEAM_LINE = 'Only your team can see this chat.'
  const AGENCY_LINE = 'The agency can see this chat.'

  it("a new chat: our team's is team only, members included; an agency user reads no line", () => {
    expect(composerState({ ...manager, chat: null })).toEqual({ canSend: true, note: TEAM_LINE })
    expect(composerState({ ...member, chat: null })).toEqual({ canSend: true, note: TEAM_LINE })
    expect(composerState({ ...agency, chat: null })).toEqual({ canSend: true, note: null })
  })

  it('a team only chat says so', () => {
    expect(composerState({ ...manager, chat: { access: 'TEAM', canWrite: true } })).toEqual({ canSend: true, note: TEAM_LINE })
    expect(composerState({ ...member, chat: { access: 'TEAM', canWrite: true } })).toEqual({ canSend: true, note: TEAM_LINE })
  })

  it("an agency's chat warns an admin or manager; a member reads it and can't send", () => {
    expect(composerState({ ...manager, chat: { access: 'AGENCY', canWrite: true } })).toEqual({ canSend: true, note: AGENCY_LINE })
    expect(composerState({ ...member, chat: { access: 'AGENCY', canWrite: false } })).toEqual({ canSend: false, note: null })
    expect(composerState({ ...agency, chat: { access: 'AGENCY', canWrite: true } })).toEqual({ canSend: true, note: null })
  })

  it("a chat picked from the list and not loaded yet follows its level", () => {
    expect(composerState({ ...member, chat: { access: 'AGENCY' } }).canSend).toBe(false)
    expect(composerState({ ...member, chat: { access: 'TEAM' } }).canSend).toBe(true)
    expect(composerState({ ...manager, chat: { access: 'AGENCY' } })).toEqual({ canSend: true, note: AGENCY_LINE })
  })

  it("an agency user's chats come without a level and work as before", () => {
    expect(composerState({ ...agency, chat: {} })).toEqual({ canSend: true, note: null })
    expect(composerState({ ...agency, chat: { canWrite: true } })).toEqual({ canSend: true, note: null })
    expect(composerState({ ...agency, chat: { canWrite: false } })).toEqual({ canSend: false, note: null })
  })

  it('what the server says about a loaded chat wins', () => {
    expect(composerState({ ...manager, chat: { access: 'TEAM', canWrite: false } })).toEqual({ canSend: false, note: null })
  })
})

describe('cardRights', () => {
  it('an admin or manager acts', () => {
    expect(cardRights({ canWrite: true, canAct: true })).toEqual({ canWrite: true, needsApproval: false })
  })

  it('a member needs an approval in a chat they can write in, and just reads an agency chat', () => {
    expect(cardRights({ canWrite: true, canAct: false })).toEqual({ canWrite: false, needsApproval: true })
    expect(cardRights({ canWrite: false, canAct: false })).toEqual({ canWrite: false, needsApproval: false })
  })
})
