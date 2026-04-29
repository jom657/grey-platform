'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Sparkles, Send, Loader2, User, Plus, ChevronDown, Zap, BookOpen,
} from 'lucide-react'
import { toast } from 'sonner'
import { startNewAssistantConversation, updateAssistantModel } from '@/actions/agents/assistant'
import { MODELS_BY_PROVIDER, PROVIDERS } from '@/lib/agents/model-constants'
import { formatCostCents } from '@/lib/agents/cost-calculator'
import { ToolCallCard, type ToolCallUI } from '@/components/agents/ToolCallCard'
import type { Agent } from '@/types/agents'

interface UIMessage {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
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
  clientId: string
  agent: Agent
}

export function ClientAssistantPanel({ clientId, agent }: Props) {
  const [open, setOpen] = useState(false)
  const [convId, setConvId] = useState<string | null>(null)
  const [messages, setMessages] = useState<UIMessage[]>([])
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [isInitializing, setIsInitializing] = useState(false)
  const [showModelPicker, setShowModelPicker] = useState(false)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [selectedProvider, setSelectedProvider] = useState<string>(agent.provider)
  const [selectedModel, setSelectedModel] = useState<string>(agent.model)
  const [isPending, startTransition] = useTransition()
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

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

  const consumeStream = useCallback(async (res: Response, targetId: string): Promise<{ awaitingApproval: boolean; final: UIMessage | null }> => {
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
    return { awaitingApproval, final: finalResult }
  }, [applyToolEvent])

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || isStreaming) return

    setInput('')
    setIsStreaming(true)

    // Create conversation on first send (lazy — no empty conversations in DB)
    let activeConvId = convId
    if (!activeConvId) {
      setIsInitializing(true)
      try {
        const { conversation } = await startNewAssistantConversation(clientId)
        activeConvId = conversation.id
        setConvId(conversation.id)
      } catch {
        toast.error('Failed to initialize assistant')
        setIsStreaming(false)
        setIsInitializing(false)
        return
      }
      setIsInitializing(false)
    }

    const tempUserId = `temp-user-${Date.now()}`
    setMessages((prev) => [...prev, { id: tempUserId, role: 'USER', content: text }])

    const tempAsstId = `temp-asst-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      { id: tempAsstId, role: 'ASSISTANT', content: '', streaming: true },
    ])

    try {
      const res = await fetch('/api/agents/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: activeConvId, message: text }),
      })
      const { final, awaitingApproval } = await consumeStream(res, tempAsstId)
      setMessages((prev) => prev.map((m) => {
        if (m.id !== tempAsstId) return m
        if (final) return { ...final, toolCalls: m.toolCalls, awaitingApproval }
        return { ...m, streaming: false, awaitingApproval }
      }))
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAsstId ? { ...m, content: `Error: ${errMsg}`, streaming: false } : m
        )
      )
    } finally {
      setIsStreaming(false)
      textareaRef.current?.focus()
    }
  }

  const handleApproveTool = useCallback(async (toolCallId: string, approve: boolean) => {
    if (!convId) return
    setApprovingId(toolCallId)
    setMessages((prev) => prev.map((m) => {
      if (!m.toolCalls) return m
      const calls = m.toolCalls.map((c) => c.id === toolCallId ? { ...c, state: (approve ? 'running' : 'declined') as ToolCallUI['state'] } : c)
      return { ...m, toolCalls: calls }
    }))

    const ownerMsgId = messages.find((m) => m.toolCalls?.some((c) => c.id === toolCallId))?.id
    setIsStreaming(true)
    try {
      const res = await fetch('/api/agents/tool-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, decisions: { [toolCallId]: { approve } } }),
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
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const handleNewChat = () => {
    startTransition(async () => {
      try {
        const { conversation } = await startNewAssistantConversation(clientId)
        setConvId(conversation.id)
        setMessages([])
      } catch (err) {
        toast.error('Failed to start new chat')
      }
    })
  }

  const handleModelChange = (provider: string, model: string) => {
    startTransition(async () => {
      try {
        await updateAssistantModel(clientId, provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER', model)
        setSelectedProvider(provider)
        setSelectedModel(model)
        setShowModelPicker(false)
        // Start fresh conversation with new model
        const { conversation } = await startNewAssistantConversation(clientId)
        setConvId(conversation.id)
        setMessages([])
        toast.success('Model updated — new conversation started')
      } catch (err) {
        toast.error('Failed to update model')
      }
    })
  }

  const modelsForProvider = MODELS_BY_PROVIDER[selectedProvider] ?? []

  const modelLabel =
    MODELS_BY_PROVIDER[selectedProvider]?.find((m) => m.value === selectedModel)?.label ??
    selectedModel

  return (
    <>
      {/* Floating trigger button */}
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-40 flex items-center gap-2 px-4 py-3 rounded-2xl shadow-2xl text-sm font-semibold transition-all duration-200 hover:scale-105 active:scale-95"
        style={{
          background: 'linear-gradient(135deg, #7c3aed 0%, #4f46e5 50%, #2563eb 100%)',
          color: '#fff',
          boxShadow: '0 8px 32px rgba(124, 58, 237, 0.45)',
        }}
      >
        <Sparkles className="w-4 h-4" />
        <span>Client Assistant</span>
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="w-full sm:w-[480px] p-0 flex flex-col gap-0 border-l border-white/10"
          style={{ background: '#0f0f13' }}
        >
          {/* Header */}
          <SheetHeader className="p-0">
            <div
              className="px-5 py-4 flex items-center gap-3"
              style={{
                background: 'linear-gradient(135deg, rgba(124,58,237,0.2) 0%, rgba(79,70,229,0.15) 100%)',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
                style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
              >
                ✨
              </div>
              <div className="flex-1 min-w-0">
                <SheetTitle className="text-sm font-semibold text-white leading-tight">
                  Client Assistant
                </SheetTitle>
                <button
                  onClick={() => setShowModelPicker(!showModelPicker)}
                  className="flex items-center gap-1 text-xs text-white/50 hover:text-white/80 transition-colors mt-0.5"
                >
                  <span className="truncate max-w-[200px]">{modelLabel}</span>
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>
              </div>
              <button
                onClick={handleNewChat}
                disabled={isPending}
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors text-white/50 hover:text-white"
                title="New conversation"
              >
                {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              </button>
            </div>

            {/* Model picker dropdown */}
            {showModelPicker && (
              <div
                className="px-4 py-3 space-y-2 border-b border-white/08"
                style={{ background: 'rgba(255,255,255,0.03)' }}
              >
                <div className="flex gap-2">
                  {PROVIDERS.map((p) => (
                    <button
                      key={p.value}
                      onClick={() => {
                        setSelectedProvider(p.value)
                        const first = MODELS_BY_PROVIDER[p.value]?.[0]?.value
                        if (first) setSelectedModel(first)
                      }}
                      className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                        selectedProvider === p.value
                          ? 'bg-violet-600 text-white'
                          : 'bg-white/5 text-white/50 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white appearance-none cursor-pointer"
                >
                  {modelsForProvider.map((m) => (
                    <option key={m.value} value={m.value} style={{ background: '#1a1a2e' }}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="flex-1 h-7 text-xs bg-violet-600 hover:bg-violet-500"
                    onClick={() => handleModelChange(selectedProvider, selectedModel)}
                    disabled={isPending}
                  >
                    Apply & New Chat
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs border-white/10 text-white/60 hover:text-white"
                    onClick={() => setShowModelPicker(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </SheetHeader>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">
            {messages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-6">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl"
                  style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.3), rgba(79,70,229,0.2))' }}
                >
                  ✨
                </div>
                <div>
                  <p className="text-sm font-medium text-white/80">How can I help?</p>
                  <p className="text-xs text-white/40 mt-1">
                    Ask anything about this client — strategies, content ideas, file analysis, or setting up new agents.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 w-full mt-2">
                  {[
                    'Summarize what you know about this client',
                    'What documents are in the knowledge base?',
                    'Help me write a social media caption',
                  ].map((suggestion) => (
                    <button
                      key={suggestion}
                      onClick={() => { setInput(suggestion); textareaRef.current?.focus() }}
                      className="text-left px-3 py-2 rounded-xl text-xs text-white/50 hover:text-white/80 transition-colors border border-white/08 hover:border-white/15 hover:bg-white/05"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-3 ${msg.role === 'USER' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'ASSISTANT' && (
                  <div
                    className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-1 text-sm"
                    style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
                  >
                    ✨
                  </div>
                )}

                <div className={`max-w-[80%] flex flex-col gap-1 ${msg.role === 'USER' ? 'items-end' : 'items-start'}`}>
                  <div
                    className="rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap break-words leading-relaxed"
                    style={
                      msg.role === 'USER'
                        ? {
                            background: 'linear-gradient(135deg, #7c3aed, #4f46e5)',
                            color: '#fff',
                            borderBottomRightRadius: '4px',
                          }
                        : {
                            background: 'rgba(255,255,255,0.06)',
                            color: 'rgba(255,255,255,0.87)',
                            borderBottomLeftRadius: '4px',
                            border: '1px solid rgba(255,255,255,0.08)',
                          }
                    }
                  >
                    {msg.content || (msg.streaming && '')}
                    {msg.streaming && (
                      <span className="inline-block w-1.5 h-4 ml-0.5 bg-violet-400 animate-pulse rounded-sm" />
                    )}
                  </div>

                  {/* Tool calls */}
                  {msg.role === 'ASSISTANT' && msg.toolCalls && msg.toolCalls.length > 0 && (
                    <div className="space-y-1.5 w-full mt-2">
                      {msg.toolCalls.map((tc) => (
                        <ToolCallCard
                          key={tc.id}
                          call={tc}
                          onApprove={tc.state === 'proposed' ? handleApproveTool : undefined}
                          approving={approvingId === tc.id}
                        />
                      ))}
                    </div>
                  )}

                  {msg.role === 'ASSISTANT' && !msg.streaming && msg.inputTokens != null && (
                    <div className="flex gap-2 text-[10px] text-white/25 px-1">
                      <span>{msg.inputTokens}↑ {msg.outputTokens}↓</span>
                      {(msg.cachedTokens ?? 0) > 0 && (
                        <span className="flex items-center gap-0.5 text-amber-500/60">
                          <Zap className="w-2.5 h-2.5" />
                          {msg.cachedTokens} cached
                        </span>
                      )}
                      {msg.costCents != null && (
                        <span>{formatCostCents(msg.costCents)}</span>
                      )}
                    </div>
                  )}
                </div>

                {msg.role === 'USER' && (
                  <div className="w-7 h-7 rounded-xl bg-white/10 flex items-center justify-center shrink-0 mt-1">
                    <User className="w-4 h-4 text-white/60" />
                  </div>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <div
            className="p-3 space-y-2"
            style={{ borderTop: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.02)' }}
          >
            {/* Streaming indicator */}
            {isStreaming && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs" style={{ background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)' }}>
                <span className="flex gap-0.5 items-center shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                </span>
                <span className="text-violet-300/80">AI is thinking…</span>
              </div>
            )}

            {/* Tool hint */}
            <div className="flex items-center gap-2 text-[10px] text-white/25 px-0.5">
              <BookOpen className="w-3 h-3" />
              <span>Searches KB automatically. Asks before web search or saving memory.</span>
            </div>

            <div className="flex gap-2 items-end">
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask anything about this client…"
                rows={2}
                className="resize-none text-sm border-white/10 bg-white/05 text-white placeholder:text-white/30 focus-visible:ring-violet-500/50"
                disabled={isStreaming}
              />
              <Button
                size="icon"
                onClick={sendMessage}
                disabled={isStreaming || isInitializing || !input.trim()}
                className="shrink-0 bg-violet-600 hover:bg-violet-500 disabled:opacity-30"
              >
                {isStreaming ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </Button>
            </div>
            <p className="text-[10px] text-white/20 mt-1.5 text-center">
              Enter to send · Shift+Enter for new line
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
