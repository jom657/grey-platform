import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'

describe('renderMarkdownToHtml', () => {
  it('renders headings and bold', () => {
    const html = renderMarkdownToHtml('## Title\n\n**bold**')
    expect(html).toContain('<h2')
    expect(html).toContain('<strong>bold</strong>')
  })

  it('renders bullet lists', () => {
    const html = renderMarkdownToHtml('- one\n- two')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>one</li>')
  })

  it('renders inline links', () => {
    const html = renderMarkdownToHtml('See [docs](https://x)')
    expect(html).toMatch(/<a href="https:\/\/x"[^>]*>docs<\/a>/)
  })
})

describe('renderMarkdownToPlainText', () => {
  it('strips formatting', () => {
    const text = renderMarkdownToPlainText('## Title\n\n**bold** and _italic_')
    expect(text).not.toContain('#')
    expect(text).not.toContain('**')
    expect(text).toContain('Title')
    expect(text).toContain('bold')
    expect(text).toContain('italic')
  })

  it('keeps links as Label (url)', () => {
    const text = renderMarkdownToPlainText('See [docs](https://x)')
    expect(text).toContain('docs (https://x)')
  })

  it('converts bullet markers to bullets', () => {
    const text = renderMarkdownToPlainText('- one\n- two')
    expect(text).toContain('• one')
    expect(text).toContain('• two')
  })

  it('strips backticks', () => {
    const text = renderMarkdownToPlainText('Use `code` here')
    expect(text).not.toContain('`')
    expect(text).toContain('code')
  })
})
