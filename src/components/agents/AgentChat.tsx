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
      className="p-1 rounded hover:bg-white/10 transition-colors text-white/20 hover:text-white/50"
      title="Copy"
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
    </button>
  )
}

function MessageBubble({
  msg,
  agentEmoji,
  onApproveTool,
  approvingId,
}: {
  msg: UIMessage
  agentEmoji: string
  onApproveTool?: (id: string, approve: boolean) => void
  approvingId?: string | null
}) {
  return (
    <div className={`flex gap-3 group ${msg.role === 'USER' ? 'justify-end' : 'justify-start'}`}>
      {msg.role === 'ASSISTANT' && (
        <div
          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-1 text-base"
          style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.3), rgba(79,70,229,0.2))', border: '1px solid rgba(124,58,237,0.25)' }}
        >
          {agentEmoji}
        </div>
      )}

      <div className={`max-w-[78%] min-w-0 flex flex-col gap-1.5 ${msg.role === 'USER' ? 'items-end' : 'items-start'}`}>
        <div
          className="rounded-2xl px-4 py-3 text-sm leading-relaxed relative break-words min-w-0 w-full"
          style={
            msg.role === 'USER'
              ? { background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', color: '#fff', borderBottomRightRadius: '4px' }
              : { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.87)', borderBottomLeftRadius: '4px', border: '1px solid rgba(255,255,255,0.08)' }
          }
        >
          {msg.role === 'ASSISTANT' ? (
            <div className="prose prose-invert prose-sm max-w-none min-w-0 break-words
              prose-p:my-1 prose-p:leading-relaxed prose-p:break-words
              prose-headings:text-white/90 prose-headings:font-semibold prose-headings:mt-3 prose-headings:mb-1
              prose-ul:my-1 prose-ol:my-1 prose-li:my-0.5
              prose-code:bg-white/10 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-violet-300 prose-code:text-xs prose-code:break-words
              prose-pre:bg-black/40 prose-pre:border prose-pre:border-white/10 prose-pre:rounded-xl prose-pre:text-xs prose-pre:overflow-x-auto prose-pre:max-w-full prose-pre:whitespace-pre-wrap prose-pre:break-words
              prose-blockquote:border-l-violet-500/50 prose-blockquote:text-white/50
              prose-strong:text-white prose-em:text-white/70
              prose-a:text-violet-400 prose-a:no-underline hover:prose-a:underline prose-a:break-words
            ">
              {msg.streaming && !msg.content ? (
                <span className="flex items-center gap-1 py-0.5">
                  <span className="w-2 h-2 rounded-full bg-violet-400/70 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-2 h-2 rounded-full bg-violet-400/70 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-2 h-2 rounded-full bg-violet-400/70 animate-bounce" style={{ animationDelay: '300ms' }} />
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
                    <span className="inline-block w-1.5 h-4 ml-0.5 bg-violet-400 animate-pulse rounded-sm" />
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
          )}

          {/* Copy button for assistant */}
          {msg.role === 'ASSISTANT' && !msg.streaming && msg.content && (
            <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
              <CopyButton text={msg.content} />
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
          <div
            className="rounded-xl px-3 py-2 space-y-1.5 w-full"
            style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.15)' }}
          >
            <div className="flex items-center gap-1.5 text-[10px] text-amber-400/80 font-medium">
              <Globe className="w-3 h-3" /> {msg.webSources.length} web sources
            </div>
            {msg.webSources.map((src, i) => (
              <a
                key={i}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start gap-1.5 text-[11px] text-white/40 hover:text-amber-300 transition-colors leading-tight group/link"
              >
                <ExternalLink className="w-3 h-3 mt-0.5 shrink-0 group-hover/link:text-amber-400" />
                <span className="truncate">{src.title || src.url}</span>
              </a>
            ))}
          </div>
        )}

        {/* Token/cost metadata */}
        {msg.role === 'ASSISTANT' && !msg.streaming && msg.inputTokens != null && (
          <div className="flex items-center gap-2.5 text-[10px] text-white/20 px-1">
            <span>{msg.inputTokens?.toLocaleString()}↑ {msg.outputTokens?.toLocaleString()}↓</span>
            {(msg.cachedTokens ?? 0) > 0 && (
              <span className="flex items-center gap-0.5 text-amber-500/50">
                <Zap className="w-2.5 h-2.5" />{msg.cachedTokens?.toLocaleString()} cached
              </span>
            )}
            {msg.costCents != null && <span>{formatCostCents(msg.costCents)}</span>}
            {msg.modelUsed && <span className="text-white/15 truncate max-w-[120px]">{msg.modelUsed}</span>}
          </div>
        )}
      </div>

      {msg.role === 'USER' && (
        <div className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0 mt-1">
          <User className="w-4 h-4 text-white/50" />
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

    // Find the message that owns this tool call so we can append the resumed stream's content/tool events to it
    const ownerMsgId = messages.find((m) => m.toolCalls?.some((c) => c.id === toolCallId))?.id

    setIsStreaming(true)
    try {
      // Build decisions map: this approval + leave others as proposed (only this one is being acted on right now)
      const decisions: Record<string, { approve: boolean }> = { [toolCallId]: { approve } }

      const res = await fetch('/api/agents/tool-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, decisions }),
      })

      // The resumed stream may complete the existing message OR produce new content. Append to the same message bubble.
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
    <div className="flex flex-col h-full" style={{ background: '#09090b' }}>
      {/* Header */}
      <div
        className="px-5 py-3 flex items-center gap-3 shrink-0"
        style={{ background: 'rgba(255,255,255,0.02)', borderBottom: '1px solid rgba(255,255,255,0.07)' }}
      >
        <div
          className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
          style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.25), rgba(79,70,229,0.15))', border: '1px solid rgba(124,58,237,0.2)' }}
        >
          {agent.avatarEmoji ?? '🤖'}
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white truncate">{agent.name}</p>
          <p className="text-xs text-white/40 truncate">{agent.role}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Model pill */}
          {agent.isBuiltIn ? (
            <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-white/30" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
              <Lock className="w-3 h-3" />
              {currentModelLabel}
            </div>
          ) : (
            <button
              onClick={() => setShowModelPicker(!showModelPicker)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] text-white/50 hover:text-white transition-colors"
              style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
            >
              <span className="max-w-[140px] truncate">{currentModelLabel}</span>
              <ChevronDown className="w-3 h-3 shrink-0" />
            </button>
          )}

          {/* RAG / Memory badges */}
          {agent.enableRag && (
            <div className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium" style={{ background: 'rgba(14,165,233,0.12)', color: '#38bdf8' }}>
              <BookOpen className="w-2.5 h-2.5" /> RAG
            </div>
          )}
          {agent.enableMemory && (
            <div className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium" style={{ background: 'rgba(236,72,153,0.12)', color: '#f472b6' }}>
              <Brain className="w-2.5 h-2.5" /> Memory
            </div>
          )}

          {/* New chat */}
          <Button
            size="sm"
            variant="ghost"
            onClick={handleNewChat}
            disabled={isPending}
            className="h-7 px-2 text-xs text-white/40 hover:text-white hover:bg-white/08"
          >
            {isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          </Button>
        </div>
      </div>

      {/* Model picker dropdown */}
      {showModelPicker && !agent.isBuiltIn && (
        <div
          className="px-4 py-3 space-y-2 shrink-0"
          style={{ background: 'rgba(255,255,255,0.02)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div className="flex items-center gap-2 flex-wrap">
            {PROVIDERS.map((p) => (
              <button
                key={p.value}
                onClick={() => {
                  setSelectedProvider(p.value)
                  const first = MODELS_BY_PROVIDER[p.value]?.[0]?.value
                  if (first) setSelectedModel(first)
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  selectedProvider === p.value ? 'bg-violet-600 text-white' : 'bg-white/05 text-white/50 hover:bg-white/10 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="w-full bg-white/05 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white appearance-none cursor-pointer"
          >
            {modelsForProvider.map((m) => (
              <option key={m.value} value={m.value} style={{ background: '#1a1a2e' }}>{m.label}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <Button size="sm" onClick={handleApplyModel} disabled={isPending} className="flex-1 h-7 text-xs bg-violet-600 hover:bg-violet-500">
              Apply
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowModelPicker(false)} className="h-7 text-xs border-white/10 text-white/60 hover:text-white">
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div
        className="flex-1 overflow-y-auto overflow-x-hidden px-5 py-5 space-y-5 min-h-0"
        style={{
          scrollbarWidth: 'thin',
          scrollbarColor: 'rgba(124,58,237,0.25) transparent',
        }}
      >
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-4 text-center">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl"
              style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.2), rgba(79,70,229,0.15))', border: '1px solid rgba(124,58,237,0.2)' }}
            >
              {agent.avatarEmoji ?? '🤖'}
            </div>
            <div>
              <p className="text-sm font-medium text-white/70">Ready to chat</p>
              <p className="text-xs text-white/30 mt-1 max-w-xs">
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
          />
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div
        className="px-4 pt-2 pb-3 shrink-0"
        style={{ borderTop: '1px solid rgba(255,255,255,0.07)', background: 'rgba(255,255,255,0.01)' }}
      >
        {/* Compose box */}
        <div
          className="flex items-end gap-0 rounded-2xl overflow-hidden"
          style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.09)' }}
        >
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message… (Enter to send, Shift+Enter for newline)"
            rows={2}
            className="flex-1 resize-none text-sm border-0 bg-transparent text-white placeholder:text-white/25 focus-visible:ring-0 focus-visible:ring-offset-0 px-4 py-3"
            disabled={isStreaming}
          />
          <div className="flex items-end p-2 shrink-0">
            <button
              onClick={sendMessage}
              disabled={isStreaming || !input.trim()}
              className="flex items-center justify-center w-9 h-9 rounded-xl transition-all disabled:opacity-25 disabled:cursor-not-allowed"
              style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
            >
              {isStreaming
                ? <Loader2 className="w-4 h-4 animate-spin text-white" />
                : <Send className="w-4 h-4 text-white" style={{ transform: 'translateX(1px)' }} />
              }
            </button>
          </div>
        </div>

        {/* Tool hint */}
        <div className="flex items-center gap-1.5 mt-2 text-[10px] text-white/20 px-1">
          <BookOpen className="w-3 h-3 shrink-0" />
          <span>Searches KB automatically · asks before web search or saving memory</span>
        </div>
      </div>
    </div>
  )
}
