'use client'

// Agent replies and deliverables as Markdown (GFM tables, lists, links). Code blocks wrap instead of
// scrolling sideways, the same overrides as the team agent chat (src/components/agents/AgentChat.tsx).
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const WRAP = { whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' } as const

export function Markdown({ children }: { children: string }) {
  return (
    // .ai-msg-body (globals.css) is the app's token-driven Markdown typography, light and dark.
    <div className="ai-msg-body min-w-0 max-w-none break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <pre style={WRAP}>{children}</pre>,
          code: ({ children, className }) => (
            <code className={className} style={WRAP}>
              {children}
            </code>
          ),
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
