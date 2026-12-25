'use client'

// The AI agent's chats for one client (or the whole agency, clientAccountId null): past chats, the
// messages with the work each reply made, and the composer. A run's progress comes from the chat's
// event stream (/api/agency-agents/chats/<id>/events); when the run ends the chat is reloaded, so
// the saved reply and its files, large files, deliverables, proposals and action cards replace the live text. While a run is
// live the chat is also re-read every RUN_POLL_MS, so a missed event never leaves a spinner. What the
// viewer may do comes from the chat (canWrite, canAct); only our team reads whose chat it is.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { Loader2, Plus, Send, Sparkles, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createAgentChat, getAgentChat, listAgentChats, sendAgentMessage, stopAgentRun } from '@/actions/agency-agent-chat'
import type { ChatEvent } from '@/lib/agency-agents/chat-events'
import type { ChatMessageView, ChatSummary, ChatView } from '@/lib/agency-agents/chat-read'
import { formatCost, formatDuration, formatTokens } from '@/lib/ai-usage/format'
import { TEAM_READ_ONLY } from '@/lib/portal/read-only'
import { cn } from '@/lib/utils'
import {
  RUN_POLL_MS,
  activeReply,
  applyChatEvent,
  cardRights,
  chatTag,
  composerState,
  isTeamOnly,
  newLiveRun,
  replyPlaceholder,
  shouldReload,
  type AgentViewer,
  type CardRights,
  type LiveRun,
} from './chat-state'
import { ActionCard } from './ActionCard'
import { ChatTag, DeliverableCard, FileLinks } from './DeliverableCard'
import { LargeFileList } from './LargeFileRow'
import { Markdown } from './Markdown'
import { ProposalCard } from './ProposalCard'

const FAILED = 'Something went wrong. Please try again.'
const RECONNECT_MS = 3_000
const ACTIVE = ['QUEUED', 'RUNNING']
const ENDED_WITH_ERROR = ['FAILED', 'STOPPED']

type Result<T> = T | { error: string }

function isError<T extends object>(r: Result<T>): r is { error: string } {
  return !Array.isArray(r) && 'error' in r && typeof (r as { error: unknown }).error === 'string'
}

export function AgentChatPanel({
  clientAccountId,
  viewer,
  canWrite,
}: {
  clientAccountId: string | null
  viewer: AgentViewer
  /** The viewer's own right to change things; false for a team MEMBER, who still writes in team only chats. */
  canWrite: boolean
}) {
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chatId, setChatId] = useState<string | null>(null)
  const [view, setView] = useState<ChatView | null>(null)
  const [live, setLive] = useState<LiveRun | null>(null)
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)

  // The chat on screen: results for any other chat (a slow load, an old stream) are dropped.
  const currentChat = useRef<string | null>(null)
  const stream = useRef<{ chatId: string; source: EventSource } | null>(null)
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)

  const closeStream = useCallback(() => {
    stream.current?.source.close()
    stream.current = null
    if (retry.current) clearTimeout(retry.current)
    retry.current = null
  }, [])

  const refreshList = useCallback(async () => {
    try {
      const res = await listAgentChats({ clientAccountId })
      if (isError(res)) toast.error(res.error)
      else setChats(res)
    } catch {
      toast.error(FAILED)
    }
  }, [clientAccountId])

  // Shows a loaded chat (still the one on screen) and, while its reply is queued or running,
  // follows the run's stream.
  const showChat = useCallback(
    (id: string, res: ChatView) => {
      setView(res)
      const active = activeReply(res)
      if (active) {
        if (stream.current?.chatId !== id) {
          setLive(newLiveRun(active.id))
          openStream(id)
        }
      } else {
        closeStream()
        setLive(null)
      }
    },
    // openStream is declared below and only uses refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closeStream],
  )

  // Loads a chat and shows it if it is still the one on screen.
  const loadChat = useCallback(
    async (id: string) => {
      let res: Result<ChatView>
      try {
        res = await getAgentChat(id)
      } catch {
        if (currentChat.current === id) {
          toast.error(FAILED)
          setLoading(false)
        }
        return
      }
      if (currentChat.current !== id) return
      setLoading(false)
      if (isError(res)) {
        toast.error(res.error)
        setView(null)
        setLive(null)
        return
      }
      showChat(id, res)
    },
    [showChat],
  )

  function openStream(id: string) {
    closeStream()
    const source = new EventSource(`/api/agency-agents/chats/${encodeURIComponent(id)}/events`)
    stream.current = { chatId: id, source }
    source.onmessage = (msg) => {
      if (stream.current?.source !== source) return
      let e: ChatEvent
      try {
        e = JSON.parse(msg.data) as ChatEvent
      } catch {
        return
      }
      setLive((prev) => (prev ? applyChatEvent(prev, e) : prev))
    }
    source.onerror = () => {
      // The browser retries a dropped stream by itself; a refused one (CLOSED) is checked again
      // a little later by reloading the chat, which reopens the stream if the run still goes.
      if (source.readyState !== EventSource.CLOSED || stream.current?.source !== source) return
      closeStream()
      retry.current = setTimeout(() => {
        retry.current = null
        if (currentChat.current === id) void loadChat(id)
      }, RECONNECT_MS)
    }
  }

  // The run ended: stop listening and reload the chat for the saved reply and its work.
  const ended = live ? shouldReload(live) : false
  useEffect(() => {
    if (!ended) return
    const id = stream.current?.chatId ?? currentChat.current
    closeStream()
    if (id && currentChat.current === id) {
      void loadChat(id).then(() => {
        if (currentChat.current === id) void refreshList()
      })
    }
  }, [ended, closeStream, loadChat, refreshList])

  // First load for this client: the latest chat opens, if there is one.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      let res: Result<ChatSummary[]>
      try {
        res = await listAgentChats({ clientAccountId })
      } catch {
        if (!cancelled) {
          toast.error(FAILED)
          setLoading(false)
        }
        return
      }
      if (cancelled) return
      if (isError(res)) {
        toast.error(res.error)
        setLoading(false)
        return
      }
      setChats(res)
      const latest = res[0]?.id ?? null
      currentChat.current = latest
      setChatId(latest)
      if (latest) await loadChat(latest)
      else setLoading(false)
    })()
    return () => {
      cancelled = true
      currentChat.current = null
      closeStream()
    }
  }, [clientAccountId, loadChat, closeStream])

  // Keep the newest message in view (only the sheet's message list scrolls).
  const messageCount = view?.messages.length ?? 0
  const liveText = live?.text ?? ''
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messageCount, liveText, chatId])

  function pickChat(id: string) {
    if (id === currentChat.current) return
    closeStream()
    currentChat.current = id
    setChatId(id)
    setView(null)
    setLive(null)
    setLoading(true)
    void loadChat(id)
  }

  function newChat() {
    closeStream()
    currentChat.current = null
    setChatId(null)
    setView(null)
    setLive(null)
    setLoading(false)
  }

  const running = !!view?.running || (!!live && !live.ended)
  // Until a picked chat is loaded, its level comes from the list. One that is in neither was just created here.
  const { canSend, note } = composerState({ viewer, canWrite, chat: view ?? chats.find((c) => c.id === chatId) ?? null })
  const canStart = composerState({ viewer, canWrite, chat: null }).canSend
  const composerOff = !canSend || running || sending || loading

  // Safety net: while a run is live, re-read the chat every RUN_POLL_MS and show it once the reply
  // is no longer queued or running, so a missed `done` / `error` event never leaves a spinner.
  // Errors are quiet here (the next tick or the stream covers them). Cleared when the run ends,
  // the chat changes or the panel unmounts.
  useEffect(() => {
    if (!running || !chatId) return
    const id = chatId
    let busy = false
    const timer = setInterval(() => {
      if (busy || currentChat.current !== id) return
      busy = true
      void getAgentChat(id)
        .then((res) => {
          if (currentChat.current !== id || isError(res) || activeReply(res)) return
          showChat(id, res)
          void refreshList()
        })
        .catch(() => {})
        .finally(() => {
          busy = false
        })
    }, RUN_POLL_MS)
    return () => clearInterval(timer)
  }, [running, chatId, showChat, refreshList])

  async function send() {
    const text = draft.trim()
    if (!text || composerOff) return
    setSending(true)
    try {
      let id = chatId
      if (!id) {
        const created = await createAgentChat({ clientAccountId })
        if (isError(created)) {
          toast.error(created.error)
          return
        }
        id = created.chatId
        currentChat.current = id
        setChatId(id)
      }
      const sent = await sendAgentMessage({ chatId: id, text })
      if (isError(sent)) {
        toast.error(sent.error)
        // A new chat stays in the list even when its first send was refused.
        if (!chatId) void refreshList()
        return
      }
      setDraft('')
      if (currentChat.current === id) await loadChat(id)
      void refreshList()
    } catch {
      toast.error(FAILED)
    } finally {
      setSending(false)
    }
  }

  async function stop() {
    if (!chatId) return
    setStopping(true)
    try {
      const id = chatId
      const res = await stopAgentRun(id)
      if (isError(res)) toast.error(res.error)
      // Show the stopped reply now rather than waiting for the stream's event.
      else if (currentChat.current === id) void loadChat(id)
    } catch {
      toast.error(FAILED)
    } finally {
      setStopping(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  const missing = view?.missingBrain ?? []
  const messages = view?.messages ?? []
  const rights = view ? cardRights(view) : { canWrite: false }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Select value={chatId ?? ''} onValueChange={pickChat} disabled={chats.length === 0}>
          <SelectTrigger size="sm" className="w-full min-w-0 sm:w-72" aria-label="Past chats">
            <SelectValue placeholder={chats.length ? 'Past chats' : 'No past chats'} />
          </SelectTrigger>
          <SelectContent>
            {chats.map((c) => {
              const tag = chatTag(viewer, c.access)
              return (
                <SelectItem
                  key={c.id}
                  value={c.id}
                  aside={tag && <ChatTag tag={tag} className="ml-auto" />}
                >
                  <span className="block max-w-[min(60vw,24rem)] truncate">{c.title}</span>
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={newChat}
          disabled={!canStart || (chatId === null && !view)}
          title={canStart ? undefined : TEAM_READ_ONLY}
        >
          <Plus /> New chat
        </Button>
      </div>

      {missing.length > 0 && (
        <div className="border-b border-border bg-[var(--warn-soft)] px-4 py-2 text-xs text-foreground">
          <span className="font-medium text-warn">Missing from Brain:</span> {missing.join(', ')}.{' '}
          {clientAccountId && (
            <Link href={`/portal/clients/${encodeURIComponent(clientAccountId)}?tab=setup`} className="font-medium text-primary hover:underline">
              Fill it in on Setup
            </Link>
          )}
        </div>
      )}

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
              <Sparkles className="h-5 w-5" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-foreground">Chat with the AI agent</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {clientAccountId ? 'Ask for a draft, an audit or a plan for this client.' : 'Ask about any of your clients.'}
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <MessageRow key={m.id} m={m} live={live} canStop={canSend} rights={rights} teamOnly={isTeamOnly(view?.access)} clientChat={!!clientAccountId} stopping={stopping} onStop={stop} />
          ))
        )}
      </div>

      <div className="border-t border-border px-4 py-3">
        {!canSend ? (
          <p className="text-xs text-muted-foreground">{TEAM_READ_ONLY}</p>
        ) : (
          <>
            {/* Not while the first chat is still being found: the line would name the wrong readers. */}
            {note && !(loading && !chatId) && <p className="mb-2 text-xs text-muted-foreground">{note}</p>}
            <div className="flex items-end gap-2">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKeyDown}
                disabled={composerOff}
                maxLength={8000}
                rows={2}
                placeholder="Message the AI agent…"
                aria-label="Message the AI agent"
                className="max-h-48 min-h-[44px] resize-none"
              />
              <Button type="button" onClick={() => void send()} disabled={composerOff || !draft.trim()} aria-label="Send">
                {sending ? <Loader2 className="animate-spin" /> : <Send />}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function MessageRow({
  m,
  live,
  canStop,
  rights,
  teamOnly,
  clientChat,
  stopping,
  onStop,
}: {
  m: ChatMessageView
  live: LiveRun | null
  canStop: boolean
  rights: CardRights
  /** The chat is our team's own. */
  teamOnly: boolean
  clientChat: boolean
  stopping: boolean
  onStop: () => void
}) {
  if (m.role === 'USER') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5 text-sm text-foreground">{m.content}</div>
      </div>
    )
  }

  const active = m.status !== null && ACTIVE.includes(m.status)
  const following = active && live?.messageId === m.id
  const text = following && live.text.length > m.content.length ? live.text : m.content
  const statusLine =
    (following ? live.statusLine : null) ?? m.statusLines.at(-1) ?? replyPlaceholder(m.status)
  const failed = m.status !== null && ENDED_WITH_ERROR.includes(m.status)

  return (
    <div className="space-y-3">
      <div className="max-w-[85%] rounded-2xl border border-border bg-card px-4 py-2.5 text-sm text-foreground">
        {text ? <Markdown>{text}</Markdown> : !active && !failed ? <p className="text-muted-foreground">No reply.</p> : null}
        {active && (
          <div className={cn('flex items-center gap-2 text-xs text-muted-foreground', text && 'mt-2')}>
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
            <span className="min-w-0 flex-1 truncate" aria-live="polite">
              {statusLine}
            </span>
            {canStop && (
              <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onStop} disabled={stopping}>
                <Square className="h-3 w-3" /> Stop
              </Button>
            )}
          </div>
        )}
        {failed && <p className={cn('text-xs text-bad', text && 'mt-2')}>{m.error || 'The agent stopped before finishing. Please try again.'}</p>}
        {m.files.length > 0 && <FileLinks files={m.files} />}
      </div>
      {m.largeFiles.length > 0 && <LargeFileList messageId={m.id} files={m.largeFiles} teamOnly={teamOnly} clientChat={clientChat} {...rights} />}
      {m.usage && m.status !== null && ['DONE', 'STOPPED', 'FAILED'].includes(m.status) && <UsageLine usage={m.usage} />}
      {m.deliverables.map((d) => (
        <DeliverableCard key={d.id} d={d} {...rights} />
      ))}
      {m.proposals.map((p) => (
        <ProposalCard key={p.id} p={p} {...rights} />
      ))}
      {m.actions.map((a) => (
        <ActionCard key={`${a.id}:${a.version}:${a.status}`} action={a} {...rights} />
      ))}
    </div>
  )
}

function UsageLine({ usage }: { usage: NonNullable<ChatMessageView['usage']> }) {
  const parts = [`${formatTokens(usage.tokens)} tokens`]
  if (usage.steps !== null && usage.steps > 0) parts.push(`${usage.steps} ${usage.steps === 1 ? 'step' : 'steps'}`)
  if (usage.seconds !== null) parts.push(formatDuration(usage.seconds))
  if (usage.costUsd !== undefined) parts.push(formatCost(usage.costUsd))
  const title = `Input ${formatTokens(usage.inputTokens)} · Output ${formatTokens(usage.outputTokens)} · Cache writes ${formatTokens(usage.cacheWrites)} · Cache reads ${formatTokens(usage.cacheReads)}`
  return (
    <p className="px-1 text-xs text-muted-foreground" title={title}>
      {parts.join(' · ')}
    </p>
  )
}
