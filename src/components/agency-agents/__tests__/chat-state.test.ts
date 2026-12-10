import {
  RUN_POLL_MS,
  activeReply,
  applyChatEvent,
  fileSizeLabel,
  kindLabel,
  newLiveRun,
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
