'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Send, Loader2, Bot, User, Zap } from 'lucide-react'
import type { AgentMessage } from '@/types/agents'
import type { Agent } from '@/types/agents'
import { formatCostCents } from '@/lib/agents/cost-calculator'

interface Props {
  conversationId: string
  agent: Agent
  initialMessages: AgentMessage[]
}

interface UIMessage {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
  inputTokens?: number | null
  outputTokens?: number | null
  cachedTokens?: number | null
  costCents?: number | null
  modelUsed?: string | null
  streaming?: boolean
}

export function AgentChat({ conversationId, agent, initialMessages }: Props) {
  const [messages, setMessages] = useState<UIMessage[]>(
    initialMessages.filter((m) => m.role === 'USER' || m.role === 'ASSISTANT') as UIMessage[]
  )
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || isStreaming) return

    setInput('')
    setIsStreaming(true)

    // Optimistically add user message
    const tempUserId = `temp-user-${Date.now()}`
    setMessages((prev) => [...prev, { id: tempUserId, role: 'USER', content: text }])

    // Add streaming placeholder for assistant
    const tempAsstId = `temp-asst-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      { id: tempAsstId, role: 'ASSISTANT', content: '', streaming: true },
    ])

    try {
      const res = await fetch('/api/agents/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, message: text }),
      })

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let accumulatedContent = ''
      let finalResult: UIMessage | null = null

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

          let chunk: { type: string; delta?: string; result?: UIMessage; error?: string }
          try {
            chunk = JSON.parse(raw)
          } catch {
            continue
          }

          if (chunk.type === 'delta' && chunk.delta) {
            accumulatedContent += chunk.delta
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId ? { ...m, content: accumulatedContent } : m
              )
            )
          } else if (chunk.type === 'done' && chunk.result) {
            finalResult = {
              id: tempAsstId,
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

      if (finalResult) {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAsstId ? { ...finalResult!, streaming: false } : m))
        )
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAsstId ? { ...m, streaming: false } : m))
        )
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAsstId
            ? { ...m, content: `Error: ${errMsg}`, streaming: false }
            : m
        )
      )
    } finally {
      setIsStreaming(false)
      textareaRef.current?.focus()
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-3 border-b bg-muted/30">
        <span className="text-xl">{agent.avatarEmoji ?? '🤖'}</span>
        <div>
          <p className="font-semibold text-sm">{agent.name}</p>
          <p className="text-xs text-muted-foreground">{agent.role}</p>
        </div>
        <div className="ml-auto flex gap-1">
          <Badge variant="outline" className="text-xs">{agent.model}</Badge>
          {agent.enableRag && <Badge variant="secondary" className="text-xs">RAG</Badge>}
          {agent.enableMemory && <Badge variant="secondary" className="text-xs">Memory</Badge>}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <Bot className="w-10 h-10 opacity-30" />
            <p className="text-sm">Start the conversation below</p>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-3 ${msg.role === 'USER' ? 'justify-end' : 'justify-start'}`}
          >
            {msg.role === 'ASSISTANT' && (
              <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-1 text-sm">
                {agent.avatarEmoji ?? '🤖'}
              </div>
            )}

            <div className={`max-w-[75%] ${msg.role === 'USER' ? 'items-end' : 'items-start'} flex flex-col gap-1`}>
              <div
                className={`rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap break-words ${
                  msg.role === 'USER'
                    ? 'bg-primary text-primary-foreground rounded-br-sm'
                    : 'bg-muted rounded-bl-sm'
                }`}
              >
                {msg.content}
                {msg.streaming && (
                  <span className="inline-block w-1.5 h-4 ml-0.5 bg-current animate-pulse rounded-sm" />
                )}
              </div>

              {msg.role === 'ASSISTANT' && !msg.streaming && msg.inputTokens != null && (
                <div className="flex gap-2 text-[10px] text-muted-foreground px-1">
                  <span>{msg.inputTokens}↑ {msg.outputTokens}↓</span>
                  {(msg.cachedTokens ?? 0) > 0 && (
                    <span className="flex items-center gap-0.5 text-amber-600">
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
              <div className="w-7 h-7 rounded-full bg-primary flex items-center justify-center shrink-0 mt-1">
                <User className="w-4 h-4 text-primary-foreground" />
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t p-3 bg-background">
        <div className="flex gap-2 items-end">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message… (Enter to send, Shift+Enter for newline)"
            rows={2}
            className="resize-none text-sm"
            disabled={isStreaming}
          />
          <Button
            size="icon"
            onClick={sendMessage}
            disabled={isStreaming || !input.trim()}
          >
            {isStreaming ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
