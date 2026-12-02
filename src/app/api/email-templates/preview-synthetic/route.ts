import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import * as React from 'react'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import { renderMarkdownToHtml } from '@/lib/markdown'
import { getPlatformBrand } from '@/lib/platform/brand'
import { CLIENT_MAIL_ACCENT } from '@/lib/platform/agency-brand'

// Team-only template editor preview with synthetic data and no project: it
// shows the neutral platform name. Real sends use the project's agency (E2).

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json()) as { subject?: string; bodyMarkdown?: string }
  const subject = (body.subject ?? '').slice(0, 500)
  const md = (body.bodyMarkdown ?? '').slice(0, 50_000)

  const bodyHtml = renderMarkdownToHtml(md)
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: getPlatformBrand().name,
    agencyLogoUrl: null,
    agencyPrimaryColor: CLIENT_MAIL_ACCENT,
    clientName: 'Acme Co',
    subject,
    bodyHtml,
    inlineAttachments: [],
  })
  const { render } = await import('@react-email/components')
  const html = await render(reactEl)
  return NextResponse.json({ html })
}
