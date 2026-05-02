import { marked } from 'marked'

marked.use({ gfm: true, breaks: false })

export function renderMarkdownToHtml(md: string): string {
  return marked.parse(md, { async: false }) as string
}

export function renderMarkdownToPlainText(md: string): string {
  // Replace links [label](url) with "label (url)"
  let s = md.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
  // Strip heading markers
  s = s.replace(/^#{1,6}\s+/gm, '')
  // Strip bold/italic markers
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/\*([^*]+)\*/g, '$1')
  s = s.replace(/_([^_]+)_/g, '$1')
  // Strip backtick code
  s = s.replace(/`([^`]+)`/g, '$1')
  // Normalize bullet markers
  s = s.replace(/^[-*+]\s+/gm, '• ')
  return s
}
