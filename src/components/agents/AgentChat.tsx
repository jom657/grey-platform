'use client'

import { useEffect, useRef, useState, useTransition, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Send, Loader2, User, Zap, Globe, ExternalLink,
  Plus, ChevronDown, BookOpen, Brain, Lock,
  Copy, Check,
} from 'lucide-react'
import { toast } from 'sonner'
import { updateAgent } from '@/actions/agents/agents'
import { createConversation } from '@/actions/agents/conversations'
import { MODELS_BY_PROVIDER, PROVIDERS } from '@/lib/agents/model-constants'
import { formatCostCents } from '@/lib/agents/cost-calculator'
import { ToolCallCard, type ToolCallUI } from '@/components/agents/ToolCallCard'
import { SaveToLibraryButton } from '@/components/agents/SaveToLibraryButton'
import type { AgentMessage } from '@/types/agents'
import type { WebSearchResult } from '@/lib/agents/tools/web-search'

// Prisma Agent type shape (only the fields we use)
interface AgentShape {
  id: string
  name: string
  role: string
  avatarEmoji?: string | null
  provider: string
  model: string
  enableRag: boolean
  enableMemory: boolean
  isBuiltIn: boolean
}

interface UIMessage {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
  webSources?: WebSearchResult[]
  toolCalls?: ToolCallUI[]
  awaitingApproval?: boolean
  inputTokens?: number | null
  outputTokens?: number | null
  cachedTokens?: number | null
  costCents?: number | null
  modelUsed?: string | null
  streaming?: boolean
}

interface Props {
  conversationId?: string | null
  agent: AgentShape
  clientId: string
  initialMessages: AgentMessage[]
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <button
      onClick={copy}
      className="p-1 rounded hover:bg-muted/70 transition-colors text-muted-foreground hover:text-foreground"
      title="Copy"
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

function MessageBubble({
  msg,
  agentEmoji,
  onApproveTool,
  approvingId,
  clientId,
  agentId,
  conversationId,
}: {
  msg: UIMessage
  agentEmoji: string
  onApproveTool?: (id: string, approve: boolean) => void
  approvingId?: string | null
  clientId: string
  agentId: string
  conversationId?: string | null
}) {
  return (
    <div className={`flex gap-3 group ${msg.role === 'USER' ? 'justify-end' : 'justify-start'}`}>
      {msg.role === 'ASSISTANT' && (
        <div className="flex h-8 w-8 items-center justify-center rounded-xl shrink-0 mt-1 text-base bg-primary/12 ring-1 ring-inset ring-primary/25">
          {agentEmoji}
        </div>
      )}

      <div className={`max-w-[78%] min-w-0 flex flex-col gap-1.5 ${msg.role === 'USER' ? 'items-end' : 'items-start'}`}>
        <div
          className={`rounded-2xl px-4 py-3 text-sm leading-relaxed relative break-words min-w-0 w-full ${
            msg.role === 'USER'
              ? 'bg-brand-gradient text-white rounded-br-[4px]'
              : 'bg-muted/60 text-foreground rounded-bl-[4px] border border-border/60'
          }`}
        >
          {msg.role === 'ASSISTANT' ? (
            <div className="prose prose-sm max-w-none min-w-0 break-words dark:prose-invert
              prose-p:my-1 prose-p:leading-relaxed prose-p:break-words prose-p:text-foreground/90
              prose-headings:text-foreground prose-headings:font-semibold prose-headings:mt-3 prose-headings:mb-1
              prose-ul:my-1 prose-ol:my-1 prose-li:my-0.5 prose-li:text-foreground/90
              prose-code:bg-muted prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-primary prose-code:text-xs prose-code:break-words prose-code:before:content-none prose-code:after:content-none
              prose-pre:bg-card prose-pre:border prose-pre:border-border/60 prose-pre:rounded-xl prose-pre:text-xs prose-pre:overflow-x-auto prose-pre:max-w-full prose-pre:whitespace-pre-wrap prose-pre:break-words
              prose-blockquote:border-l-primary/50 prose-blockquote:text-muted-foreground
              prose-strong:text-foreground prose-em:text-foreground/80
              prose-a:text-primary prose-a:no-underline hover:prose-a:underline prose-a:break-words
            ">
              {msg.streaming && !msg.content ? (
                <span className="flex items-center gap-1 py-0.5">
                  <span className="h-2 w-2 rounded-full bg-primary/70 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="h-2 w-2 rounded-full bg-primary/70 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="h-2 w-2 rounded-full bg-primary/70 animate-bounce" style={{ animationDelay: '300ms' }} />
                </span>
              ) : (
                <>
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      pre: ({ children }) => (
                        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                          {children}
                        </pre>
                      ),
                      code: ({ children, className }) => (
                        <code className={className} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                          {children}
                        </code>
                      ),
                    }}
                  >
                    {msg.content}
                  </ReactMarkdown>
                  {msg.streaming && (
                    <span className="inline-block w-1.5 h-4 ml-0.5 bg-primary animate-pulse rounded-sm" />
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
          )}

          {/* Copy + Save to Library buttons for assistant */}
          {msg.role === 'ASSISTANT' && !msg.streaming && msg.content && (
            <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5">
              <CopyButton text={msg.content} />
              <SaveToLibraryButton
                clientId={clientId}
                agentId={agentId}
                conversationId={conversationId}
                body={msg.content}
              />
            </div>
          )}
        </div>

        {/* Tool calls */}
        {msg.role === 'ASSISTANT' && msg.toolCalls && msg.toolCalls.length > 0 && (
          <div className="space-y-1.5 w-full">
            {msg.toolCalls.map((tc) => (
              <ToolCallCard
                key={tc.id}
                call={tc}
                onApprove={tc.state === 'proposed' ? onApproveTool : undefined}
                approving={approvingId === tc.id}
              />
            ))}
          </div>
        )}

        {/* Web sources */}
        {msg.role === 'ASSISTANT' && !msg.streaming && msg.webSources && msg.webSources.length > 0 && (
          <div className="rounded-xl px-3 py-2 space-y-1.5 w-full bg-amber-500/[0.06] border border-amber-500/20">
            <div className="flex items-center gap-1.5 text-[10px] text-amber-500 font-semibold">
              <Globe className="h-3 w-3" /> {msg.webSources.length} web sources
            </div>
            {msg.webSources.map((src, i) => (
              <a
                key={i}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start gap-1.5 text-[11px] text-muted-foreground hover:text-amber-500 transition-colors leading-tight group/link"
              >
                <ExternalLink className="h-3 w-3 mt-0.5 shrink-0 group-hover/link:text-amber-500" />
                <span className="truncate">{src.title || src.url}</span>
              </a>
            ))}
          </div>
        )}

        {/* Token/cost metadata */}
        {msg.role === 'ASSISTANT' && !msg.streaming && msg.inputTokens != null && (
          <div className="flex items-center gap-2.5 text-[10px] text-muted-foreground/80 px-1">
            <span>{msg.inputTokens?.toLocaleString()}↑ {msg.outputTokens?.toLocaleString()}↓</span>
            {(msg.cachedTokens ?? 0) > 0 && (
              <span className="flex items-center gap-0.5 text-amber-500/80">
                <Zap className="h-2.5 w-2.5" />{msg.cachedTokens?.toLocaleString()} cached
              </span>
            )}
            {msg.costCents != null && <span>{formatCostCents(msg.costCents)}</span>}
            {msg.modelUsed && <span className="text-muted-foreground/60 truncate max-w-[120px]">{msg.modelUsed}</span>}
          </div>
        )}
      </div>

      {msg.role === 'USER' && (
        <div className="flex h-8 w-8 items-center justify-center rounded-xl shrink-0 mt-1 bg-muted ring-1 ring-inset ring-border/60">
          <User className="h-4 w-4 text-muted-foreground" />
        </div>
      )}
    </div>
  )
}

export function AgentChat({ conversationId: initialConvId, agent, clientId, initialMessages }: Props) {
  const router = useRouter()
  const [convId, setConvId] = useState<string | null | undefined>(initialConvId)
  const [messages, setMessages] = useState<UIMessage[]>(
    initialMessages.filter((m) => m.role === 'USER' || m.role === 'ASSISTANT') as unknown as UIMessage[]
  )
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [showModelPicker, setShowModelPicker] = useState(false)
  const [selectedProvider, setSelectedProvider] = useState(agent.provider)
  const [selectedModel, setSelectedModel] = useState(agent.model)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Apply a tool-call event to the current assistant message in flight
  const applyToolEvent = useCallback((targetId: string, ev: { type: string; id?: string; name?: string; args?: Record<string, unknown>; ok?: boolean; summary?: string; sources?: { title: string; url?: string }[] }) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== targetId) return m
        const calls = m.toolCalls ? [...m.toolCalls] : []
        const idx = calls.findIndex((c) => c.id === ev.id)
        if (ev.type === 'tool_call_proposed' && ev.id && ev.name) {
          if (idx === -1) calls.push({ id: ev.id, name: ev.name, args: ev.args ?? {}, state: 'proposed' })
        } else if (ev.type === 'tool_call_running' && ev.id) {
          if (idx === -1) calls.push({ id: ev.id, name: ev.name ?? '', args: ev.args ?? {}, state: 'running' })
          else calls[idx] = { ...calls[idx], state: 'running' }
        } else if (ev.type === 'tool_call_result' && ev.id) {
          const next = { state: (ev.ok ? 'done' : 'error') as ToolCallUI['state'], summary: ev.summary, sources: ev.sources }
          if (idx === -1) calls.push({ id: ev.id, name: ev.name ?? '', args: ev.args ?? {}, ...next })
          else calls[idx] = { ...calls[idx], ...next }
        }
        return { ...m, toolCalls: calls }
      })
    )
  }, [])

  const consumeStream = useCallback(async (res: Response, targetId: string): Promise<{ awaitingApproval: boolean; final: UIMessage | null; finalContent: string }> => {
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${await res.text()}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let accumulatedContent = ''
    let finalResult: UIMessage | null = null
    let awaitingApproval = false

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const raw = line.slice(6).trim()
        if (raw === '[DONE]') continue
        let chunk: { type: string; delta?: string; result?: UIMessage; error?: string; id?: string; name?: string; args?: Record<string, unknown>; ok?: boolean; summary?: string; sources?: { title: string; url?: string }[]; toolCallIds?: string[]; from?: string; to?: string; reason?: string }
        try { chunk = JSON.parse(raw) } catch { continue }

        if (chunk.type === 'delta' && chunk.delta) {
          accumulatedContent += chunk.delta
          setMessages((prev) => prev.map((m) => m.id === targetId ? { ...m, content: accumulatedContent } : m))
        } else if (chunk.type === 'tool_call_proposed' || chunk.type === 'tool_call_running' || chunk.type === 'tool_call_result') {
          applyToolEvent(targetId, chunk)
        } else if (chunk.type === 'paused_for_approval') {
          awaitingApproval = true
          setMessages((prev) => prev.map((m) => m.id === targetId ? { ...m, awaitingApproval: true, streaming: false } : m))
        } else if (chunk.type === 'model_escalated') {
          toast.info(`↑ Escalated to ${chunk.to ?? 'stronger model'}`, { description: chunk.reason })
        } else if (chunk.type === 'done' && chunk.result) {
          finalResult = {
            id: targetId,
            role: 'ASSISTANT',
            content: chunk.result.content ?? accumulatedContent,
            inputTokens: chunk.result.inputTokens,
            outputTokens: chunk.result.outputTokens,
            cachedTokens: chunk.result.cachedTokens,
            costCents: chunk.result.costCents,
            modelUsed: chunk.result.modelUsed,
            streaming: false,
          }
        } else if (chunk.type === 'error') {
          throw new Error(chunk.error ?? 'Stream error')
        }
      }
    }
    return { awaitingApproval, final: finalResult, finalContent: accumulatedContent }
  }, [applyToolEvent])

  const sendMessage = useCallback(async () => {
    const text = input.trim()
    if (!text || isStreaming) return

    setInput('')
    setIsStreaming(true)

    const tempUserId = `temp-user-${Date.now()}`
    setMessages((prev) => [...prev, { id: tempUserId, role: 'USER', content: text }])

    const tempAsstId = `temp-asst-${Date.now()}`
    setMessages((prev) => [...prev, { id: tempAsstId, role: 'ASSISTANT', content: '', streaming: true }])

    try {
      // Lazy conversation creation on first send
      let activeConvId = convId
      if (!activeConvId) {
        const { conversation } = await createConversation(clientId, agent.id)
        activeConvId = conversation.id
        setConvId(activeConvId)
        router.replace(`/agents/clients/${clientId}/agents/${agent.id}?conversationId=${activeConvId}`)
      }

      const res = await fetch('/api/agents/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: activeConvId, message: text }),
      })

      const { final, awaitingApproval } = await consumeStream(res, tempAsstId)

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== tempAsstId) return m
          if (final) return { ...final, toolCalls: m.toolCalls, awaitingApproval }
          return { ...m, streaming: false, awaitingApproval }
        })
      )
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      setMessages((prev) =>
        prev.map((m) => m.id === tempAsstId ? { ...m, content: `Error: ${errMsg}`, streaming: false } : m)
      )
    } finally {
      setIsStreaming(false)
      textareaRef.current?.focus()
    }
  }, [input, isStreaming, convId, clientId, agent.id, router, consumeStream])

  const handleApproveTool = useCallback(async (toolCallId: string, approve: boolean) => {
    if (!convId) return
    setApprovingId(toolCallId)
    // Optimistically update the card state
    setMessages((prev) => prev.map((m) => {
      if (!m.toolCalls) return m
      const calls = m.toolCalls.map((c) => c.id === toolCallId ? { ...c, state: (approve ? 'running' : 'declined') as ToolCallUI['state'] } : c)
      return { ...m, toolCalls: calls }
    }))

    // Find the message that owns this tool call
    const ownerMsgId = messages.find((m) => m.toolCalls?.some((c) => c.id === toolCallId))?.id

    setIsStreaming(true)
    try {
      const decisions: Record<string, { approve: boolean }> = { [toolCallId]: { approve } }

      const res = await fetch('/api/agents/tool-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, decisions }),
      })

      const targetId = ownerMsgId ?? `temp-asst-resume-${Date.now()}`
      if (!ownerMsgId) {
        setMessages((prev) => [...prev, { id: targetId, role: 'ASSISTANT', content: '', streaming: true }])
      } else {
        setMessages((prev) => prev.map((m) => m.id === targetId ? { ...m, awaitingApproval: false, streaming: true, content: '' } : m))
      }

      const { final, awaitingApproval } = await consumeStream(res, targetId)

      setMessages((prev) => prev.map((m) => {
        if (m.id !== targetId) return m
        if (final) return { ...final, toolCalls: m.toolCalls, awaitingApproval }
        return { ...m, streaming: false, awaitingApproval }
      }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setIsStreaming(false)
      setApprovingId(null)
    }
  }, [convId, messages, consumeStream])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  const handleNewChat = () => {
    startTransition(async () => {
      try {
        const { conversation } = await createConversation(clientId, agent.id)
        router.push(`/agents/clients/${clientId}/agents/${agent.id}?conversationId=${conversation.id}`)
      } catch {
        toast.error('Failed to create conversation')
      }
    })
  }

  const handleApplyModel = () => {
    startTransition(async () => {
      try {
        await updateAgent(agent.id, { provider: selectedProvider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER', model: selectedModel })
        setShowModelPicker(false)
        toast.success('Model updated')
      } catch {
        toast.error('Failed to update model')
      }
    })
  }

  const modelsForProvider = MODELS_BY_PROVIDER[selectedProvider] ?? []
  const currentModelLabel = MODELS_BY_PROVIDER[agent.provider]?.find((m) => m.value === agent.model)?.label ?? agent.model

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Header */}
      <div className="px-5 py-3 flex items-center gap-3 shrink-0 bg-muted/40 border-b border-border/60">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl text-lg shrink-0 bg-primary/12 ring-1 ring-inset ring-primary/25">
          {agent.avatarEmoji ?? '🤖'}
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{agent.name}</p>
          <p className="text-xs text-muted-foreground truncate">{agent.role}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Model pill */}
          {agent.isBuiltIn ? (
            <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-muted-foreground bg-muted/60 ring-1 ring-inset ring-border/60">
              <Lock className="h-3 w-3" />
              {currentModelLabel}
            </div>
          ) : (
            <button
              onClick={() => setShowModelPicker(!showModelPicker)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] text-foreground/80 hover:text-foreground bg-muted/60 hover:bg-muted ring-1 ring-inset ring-border/60 transition-colors"
            >
              <span className="max-w-[140px] truncate">{currentModelLabel}</span>
              <ChevronDown className="h-3 w-3 shrink-0" />
            </button>
          )}

          {/* RAG / Memory badges */}
          {agent.enableRag && (
            <div className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-accent/12 text-accent ring-1 ring-inset ring-accent/20">
              <BookOpen className="h-2.5 w-2.5" /> RAG
            </div>
          )}
          {agent.enableMemory && (
            <div className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-rose-500/12 text-rose-500 ring-1 ring-inset ring-rose-500/20">
              <Brain className="h-2.5 w-2.5" /> Memory
            </div>
          )}

          {/* New chat */}
          <Button
            size="sm"
            variant="ghost"
            onClick={handleNewChat}
            disabled={isPending}
            className="h-7 px-2 text-xs"
          >
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {/* Model picker dropdown */}
      {showModelPicker && !agent.isBuiltIn && (
        <div className="px-4 py-3 space-y-2 shrink-0 bg-muted/30 border-b border-border/60">
          <div className="flex items-center gap-2 flex-wrap">
            {PROVIDERS.map((p) => (
              <button
                key={p.value}
                onClick={() => {
                  setSelectedProvider(p.value)
                  const first = MODELS_BY_PROVIDER[p.value]?.[0]?.value
                  if (first) setSelectedModel(first)
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ring-1 ring-inset ${
                  selectedProvider === p.value
                    ? 'bg-primary text-primary-foreground ring-primary/40'
                    : 'bg-muted/60 text-muted-foreground ring-border/60 hover:bg-muted hover:text-foreground'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="w-full bg-card border border-border/70 rounded-lg px-3 py-1.5 text-xs text-foreground appearance-none cursor-pointer"
          >
            {modelsForProvider.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <Button size="sm" onClick={handleApplyModel} disabled={isPending} className="flex-1 h-7 text-xs">
              Apply
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowModelPicker(false)} className="h-7 text-xs">
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden scroll-modern px-5 py-5 space-y-5 min-h-0">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl text-2xl bg-primary/12 ring-1 ring-inset ring-primary/25">
              {agent.avatarEmoji ?? '🤖'}
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Ready to chat</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                {agent.enableRag ? 'This agent has access to the knowledge base.' : 'Type a message to begin.'}
              </p>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            msg={msg}
            agentEmoji={agent.avatarEmoji ?? '🤖'}
            onApproveTool={handleApproveTool}
            approvingId={approvingId}
            clientId={clientId}
            agentId={agent.id}
            conversationId={convId}
          />
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div className="px-4 pt-2 pb-3 shrink-0 border-t border-border/60 bg-muted/20">
        {/* Compose box */}
        <div className="flex items-end gap-0 rounded-2xl overflow-hidden bg-card border border-border/70 focus-within:border-primary/40 transition-colors">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message… (Enter to send, Shift+Enter for newline)"
            rows={2}
            className="flex-1 resize-none text-sm border-0 bg-transparent text-foreground placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0 px-4 py-3"
            disabled={isStreaming}
          />
          <div className="flex items-end p-2 shrink-0">
            <button
              onClick={sendMessage}
              disabled={isStreaming || !input.trim()}
              className="flex items-center justify-center h-9 w-9 rounded-xl transition-all disabled:opacity-25 disabled:cursor-not-allowed bg-brand-gradient text-white shadow-sm"
            >
              {isStreaming
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <Send className="h-4 w-4" style={{ transform: 'translateX(1px)' }} />
              }
            </button>
          </div>
        </div>

        {/* Tool hint */}
        <div className="flex items-center gap-1.5 mt-2 text-[10px] text-muted-foreground/80 px-1">
          <BookOpen className="h-3 w-3 shrink-0" />
          <span>Searches KB automatically · asks before web search or saving memory</span>
        </div>
      </div>
    </div>
  )
}
