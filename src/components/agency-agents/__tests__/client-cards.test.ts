/**
 * @jest-environment node
 */
// The client page's agent cards, as markup: whose work a card is (our team only), the line about Drive,
// and the card an agency gets when only our team's finished work is shown.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('@/actions/agency-agent-work', () => ({}))
jest.mock('@/actions/agency-agent-chat', () => ({}))
jest.mock('../ActionEditDialog', () => ({ ActionEditDialog: () => null }))
jest.mock('../ProfileUpdateBody', () => ({ ProfileUpdateBody: () => null, ProfileResultList: () => null }))
jest.mock('../Markdown', () => ({ Markdown: ({ children }: { children: string }) => children }))

import type { ActionView, DeliverableView } from '@/lib/agency-agents/chat-read'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ActionCard } from '../ActionCard'
import { ClientActionsCard } from '../ClientActionsCard'
import { ClientDeliverablesCard } from '../ClientDeliverablesCard'
import { DeliverableCard } from '../DeliverableCard'

const DRIVE_LINE = 'The agency can open this file.'

const action = (over: Partial<ActionView> = {}): ActionView => ({
  id: 'a1',
  actionKind: 'google_doc',
  status: 'PENDING',
  version: 0,
  payload: {},
  preview: { title: 'Google Doc', fields: [], body: 'Text', imageFile: null, scheduledFor: null, via: null, review: null, profile: null },
  imageFileId: null,
  clientAccountId: 'cA',
  clientName: 'Acme Plumbing',
  agentKey: 'assistant',
  error: null,
  resultUrl: null,
  resultNote: null,
  canCancel: false,
  lastProfileUpdateAt: null,
  createdAt: '2026-12-17T00:00:00.000Z',
  byAccountTeam: false,
  ...over,
})

const deliverable = (over: Partial<DeliverableView> = {}): DeliverableView => ({
  id: 'd1',
  kind: 'BLOG_POST',
  title: 'Winter tips',
  body: 'Text',
  clientAccountId: 'cA',
  clientName: 'Acme Plumbing',
  files: [],
  driveUrl: null,
  wordpressPostId: null,
  canWordPress: true,
  createdAt: '2026-12-17T00:00:00.000Z',
  ...over,
})

const html = <P extends object>(component: React.ComponentType<P>, props: P) =>
  renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(component, props)))
const actions = (over: Partial<React.ComponentProps<typeof ClientActionsCard>>) =>
  html(ClientActionsCard, { actions: [], canWrite: true, viewer: 'team', ...over })
const saved = (over: Partial<React.ComponentProps<typeof ClientDeliverablesCard>>) =>
  html(ClientDeliverablesCard, { deliverables: [], canWrite: true, viewer: 'team', ...over })

describe('whose work it is, on the client page', () => {
  it('our team reads "Team only" or "Agency" on every card', () => {
    for (const [access, tag, other] of [['TEAM', 'Team only', '>Agency<'], ['AGENCY', '>Agency<', 'Team only']] as const) {
      for (const h of [actions({ actions: [action({ access })] }), saved({ deliverables: [deliverable({ access })] })]) {
        expect(h).toContain(tag)
        expect(h).not.toContain(other)
      }
    }
  })

  it('an agency user reads no tag and no Drive line, whatever the rows hold', () => {
    for (const access of [undefined, 'AGENCY', 'TEAM'] as const) {
      const h = actions({ viewer: 'agency', actions: [action({ access })] }) + saved({ viewer: 'agency', deliverables: [deliverable({ access })] })
      expect(h).not.toMatch(/Team only|>Agency</)
    }
    const h = actions({ viewer: 'agency', actions: [action()] }) + saved({ viewer: 'agency', deliverables: [deliverable()] })
    expect(h).not.toContain(DRIVE_LINE)
  })
})

describe('the Drive line', () => {
  it("is on our team's private saved work until it is in Drive, on the page and in a chat alike", () => {
    expect(saved({ deliverables: [deliverable({ access: 'TEAM' })] })).toContain(DRIVE_LINE)
    expect(html(DeliverableCard, { d: deliverable({ access: 'TEAM' }), canWrite: true })).toContain(DRIVE_LINE)
    expect(saved({ deliverables: [deliverable({ access: 'AGENCY' })] })).not.toContain(DRIVE_LINE)
    expect(saved({ deliverables: [deliverable({ access: 'TEAM', driveUrl: 'https://docs.google.com/document/d/x/edit' })] })).not.toContain(DRIVE_LINE)
  })

  it('is on our private actions that put a file in Drive, and on no others', () => {
    for (const actionKind of ['drive_save', 'google_doc'] as const) {
      expect(actions({ actions: [action({ actionKind, access: 'TEAM' })] })).toContain(DRIVE_LINE)
      expect(html(ActionCard, { action: action({ actionKind, access: 'TEAM' }), canWrite: true })).toContain(DRIVE_LINE)
      expect(actions({ actions: [action({ actionKind, access: 'AGENCY' })] })).not.toContain(DRIVE_LINE)
    }
    expect(actions({ actions: [action({ actionKind: 'wp_draft', access: 'TEAM' })] })).not.toContain(DRIVE_LINE)
    expect(actions({ actions: [action({ status: 'DONE', access: 'TEAM' })] })).not.toContain(DRIVE_LINE)
  })
})

it('a card in a chat has no tag: the line above the composer says it', () => {
  const h = html(ActionCard, { action: action({ access: 'TEAM' }), canWrite: true }) + html(DeliverableCard, { d: deliverable({ access: 'TEAM' }), canWrite: true })
  expect(h).not.toContain('Team only')
})

it("an agency with AI agents off reads only that its account team made changes", () => {
  const done = action({ actionKind: 'gbp_post', status: 'DONE', agentKey: undefined, byAccountTeam: true })
  const h = actions({ viewer: 'agency', accountTeamOnly: true, actions: [done] })
  expect(h).toContain('Changes by your account team')
  expect(h).toContain('Changes your account team made for this client.')
  expect(h).toContain('Done by your account team')
  expect(h).not.toMatch(/agent|waiting|approve/i)
})
