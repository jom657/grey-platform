'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Send, Plus, Loader2, MessageSquare, Sparkles, Globe, ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  pmCreateConversation,
  pmListAgentConversations,
  pmGetConversation,
} from '@/actions/agents/project-invocation'

interface AgentInfo {
  id: string
  name: string
  role: string
  model: string
  provider: string
  avatarEmoji: string | null
  isBuiltIn: boolean
  isGlobal: boolean
}

interface MessageDb {
  id: string
  role: 'USER' | 'ASSISTANT' | 'TOOL' | 'SYSTEM'
  content: string
  createdAt: Date | string
}

interface UIMessage {
  id: string
  role: 'USER' | 'ASSISTANT' | 'TOOL'
  content: string
  streaming?: boolean
}

interface Props {
  projectId: string
  agent: AgentInfo
  initialConversationId: string
  initialMessages: MessageDb[]
  initialConversations: {
    id: string
    title: string | null
    updatedAt: Date | string
    startedBy?: { id: string; name: string | null; image: string | null } | null
  }[]
  // Omit when rendered inside a sheet/floating panel; the sheet has its
  // own close button and a "back" link would be redundant.
  backHref?: string
}

export function ProjectChatPanel({
  projectId,
  agent,
  initialConversationId,
  initialMessages,
  initialConversations,
  backHref,
}: Props) {
  const [convId, setConvId] = useState(initialConversationId)
  const [conversations, setConversations] = useState(initialConversations)
  const [messages, setMessages] = useState<UIMessage[]>(
    initialMessages
      .filter((m) => m.role === 'USER' || m.role === 'ASSISTANT' || m.role === 'TOOL')
      .map((m) => ({ id: m.id, role: m.role as UIMessage['role'], content: m.content })),
  )
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [pending, startTransition] = useTransition()
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function handleSend() {
    const trimmed = input.trim()
    if (!trimmed || streaming) return
    setInput('')
    const userMsgId = `u-${Date.now()}`
    const asstMsgId = `a-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'USER', content: trimmed },
      { id: asstMsgId, role: 'ASSISTANT', content: '', streaming: true },
    ])
    setStreaming(true)
    try {
      const res = await fetch('/api/agents/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: convId,
          message: trimmed,
          origin: 'PROJECT_TAB',
        }),
      })
      if (!res.ok || !res.body) {
        const text = await res.text()
        throw new Error(`HTTP ${res.status}: ${text}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let assembled = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx = buffer.indexOf('\n\n')
        while (idx !== -1) {
          const chunk = buffer.slice(0, idx).trim()
          buffer = buffer.slice(idx + 2)
          idx = buffer.indexOf('\n\n')
          if (!chunk.startsWith('data: ')) continue
          const payload = chunk.slice(6).trim()
          if (payload === '[DONE]') continue
          let ev: Record<string, unknown>
          try {
            ev = JSON.parse(payload)
          } catch {
            continue
          }
          if (ev.type === 'delta' && typeof ev.delta === 'string') {
            assembled += ev.delta
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstMsgId ? { ...m, content: assembled, streaming: true } : m,
              ),
            )
          } else if (ev.type === 'tool_call_running' && typeof ev.name === 'string') {
            const note = `\n_⚙️ Calling ${ev.name}..._\n`
            assembled += note
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstMsgId ? { ...m, content: assembled, streaming: true } : m,
              ),
            )
          } else if (ev.type === 'error' && typeof ev.error === 'string') {
            assembled += `\n\n**Error:** ${ev.error}`
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstMsgId ? { ...m, content: assembled, streaming: false } : m,
              ),
            )
          } else if (ev.type === 'done') {
            setMessages((prev) =>
              prev.map((m) => (m.id === asstMsgId ? { ...m, streaming: false } : m)),
            )
          }
        }
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === asstMsgId ? { ...m, streaming: false } : m)),
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Send failed'
      toast.error(msg)
      setMessages((prev) => prev.filter((m) => m.id !== asstMsgId))
    } finally {
      setStreaming(false)
    }
  }

  async function handleNewConversation() {
    startTransition(async () => {
      try {
        const c = await pmCreateConversation(projectId, agent.id)
        setConvId(c.id)
        setMessages([])
        // Refresh sidebar list. Stays in-place — no URL change so the chat
        // works the same whether rendered in a sheet, a floating panel, or
        // the dedicated page route.
        const list = await pmListAgentConversations(projectId, agent.id)
        setConversations(list)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to start conversation')
      }
    })
  }

  async function handleSwitchConversation(targetId: string) {
    if (targetId === convId) return
    startTransition(async () => {
      try {
        const conv = await pmGetConversation(projectId, targetId)
        setConvId(conv.id)
        setMessages(
          conv.messages
            .filter((m) => m.role === 'USER' || m.role === 'ASSISTANT' || m.role === 'TOOL')
            .map((m) => ({ id: m.id, role: m.role as UIMessage['role'], content: m.content })),
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load conversation')
      }
    })
  }

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <aside className="w-64 border-r border-border/60 flex flex-col bg-transparent dark:bg-transparent">
        <div className="p-3 border-b border-border/60 space-y-2">
          {backHref && (
            <Link
              href={backHref}
              className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to project
            </Link>
          )}
          <Button
            type="button"
            size="sm"
            onClick={handleNewConversation}
            disabled={pending}
            className="w-full gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            New conversation
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {conversations.length === 0 ? (
            <p className="p-3 text-[12px] text-muted-foreground text-center">
              No conversations yet
            </p>
          ) : (
            <ul>
              {conversations.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => handleSwitchConversation(c.id)}
                    disabled={pending && c.id !== convId}
                    className={cn(
                      'block w-full text-left px-3 py-2 text-[13px] hover:bg-muted/40 transition-colors border-l-2 disabled:opacity-60 disabled:cursor-wait',
                      c.id === convId
                        ? 'border-primary bg-muted/40 text-foreground'
                        : 'border-transparent text-muted-foreground',
                    )}
                  >
                    <div className="truncate">{c.title ?? 'Untitled conversation'}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      {c.startedBy?.name && (
                        <>
                          <span className="truncate font-medium text-foreground/70">
                            {c.startedBy.name}
                          </span>
                          <span className="opacity-50">·</span>
                        </>
                      )}
                      <span className="truncate">
                        {new Date(c.updatedAt).toLocaleString()}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 flex flex-col min-w-0">
        <header className="px-4 sm:px-6 py-3 border-b border-border/60 flex items-center gap-3">
          <span className="text-2xl" aria-hidden>
            {agent.avatarEmoji ?? '🤖'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-[15px] font-semibold tracking-tight">{agent.name}</h1>
              {agent.isGlobal && (
                <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-semibold ring-1 ring-inset bg-amber-500/12 text-amber-500 ring-amber-500/20">
                  <Globe className="h-2.5 w-2.5" />
                  Global
                </span>
              )}
            </div>
            <p className="text-[12px] text-muted-foreground line-clamp-1">{agent.role}</p>
          </div>
          <p className="hidden sm:block text-[10px] text-muted-foreground font-mono uppercase tracking-wide">
            {agent.provider} · {agent.model}
          </p>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {messages.length === 0 ? (
            <div className="mx-auto max-w-md text-center py-12 space-y-4">
              <span
                aria-hidden
                className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/12 text-2xl ring-1 ring-inset ring-primary/25"
              >
                {agent.avatarEmoji ?? '✨'}
              </span>
              <div className="space-y-1.5">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-primary" />
                  {agent.name}
                </p>
                <h3 className="text-base sm:text-[17px] font-semibold tracking-tight">
                  {agent.isBuiltIn
                    ? 'Ask anything about this project'
                    : `Start a chat with ${agent.name}`}
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {agent.isBuiltIn
                    ? 'Get a quick answer, a summary of where we’re at, or help drafting something — the assistant knows this client’s brand, voice, and project context.'
                    : agent.role}
                </p>
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <MessageBubble key={m.id} message={m} agentEmoji={agent.avatarEmoji} />
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <footer className="border-t border-border/60 p-3 sm:p-4">
          <div className="flex items-end gap-2">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              placeholder="Type a message..."
              rows={2}
              className="resize-none flex-1"
            />
            <Button onClick={handleSend} disabled={!input.trim() || streaming} className="gap-1.5">
              {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send
            </Button>
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            <MessageSquare className="inline h-3 w-3 mr-0.5" />
            Conversations from the project tab don't write training data back to {agent.name}.
          </p>
        </footer>
      </main>
    </div>
  )
}

function MessageBubble({
  message,
  agentEmoji,
}: {
  message: UIMessage
  agentEmoji: string | null
}) {
  const isUser = message.role === 'USER'
  const isTool = message.role === 'TOOL'
  // User messages stay plain text — no markdown rendering needed and we
  // don't want a user's stray `![]()` to become an `<img>`. Assistant +
  // tool messages render markdown so generate_image URLs become real
  // inline images.
  const renderAsMarkdown = !isUser
  const content = message.content || (message.streaming ? '...' : '')

  return (
    <div className={cn('flex gap-3', isUser ? 'justify-end' : 'justify-start')}>
      {!isUser && (
        <span className="text-xl shrink-0 mt-1" aria-hidden>
          {isTool ? '⚙️' : agentEmoji ?? '🤖'}
        </span>
      )}
      <div
        className={cn(
          'max-w-[80%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-relaxed break-words',
          isUser
            ? 'bg-primary text-primary-foreground whitespace-pre-wrap'
            : isTool
              ? 'bg-muted/60 text-muted-foreground italic text-[12.5px] whitespace-pre-wrap'
              : 'bg-muted/40',
        )}
      >
        {renderAsMarkdown ? (
          <div className="prose prose-sm max-w-none dark:prose-invert prose-p:my-1 prose-img:rounded-lg prose-img:my-2 prose-img:max-h-[420px] prose-a:text-primary prose-a:underline-offset-2">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                // Force any rendered <img> to a sane max width and lazy-load.
                img: ({ ...props }) => (
                  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
                  <img loading="lazy" {...props} />
                ),
                a: ({ ...props }) => (
                  <a target="_blank" rel="noopener noreferrer" {...props} />
                ),
              }}
            >
              {content}
            </ReactMarkdown>
          </div>
        ) : (
          <span className="whitespace-pre-wrap">{content}</span>
        )}
      </div>
    </div>
  )
}
