import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import * as React from 'react'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import { renderMarkdownToHtml } from '@/lib/markdown'
import { houseBrandName } from '@/lib/platform/brand'

// Task emails only go to HOUSE clients, so the preview shows the house name.
const AGENCY_NAME = process.env.AGENCY_NAME ?? houseBrandName()
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json()) as { subject?: string; bodyMarkdown?: string }
  const subject = (body.subject ?? '').slice(0, 500)
  const md = (body.bodyMarkdown ?? '').slice(0, 50_000)

  const bodyHtml = renderMarkdownToHtml(md)
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: 'Acme Co',
    subject,
    bodyHtml,
    inlineAttachments: [],
  })
  const { render } = await import('@react-email/components')
  const html = await render(reactEl)
  return NextResponse.json({ html })
}
