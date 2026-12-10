/**
 * @jest-environment node
 */
// The WordPress and Drive executors (W3 Task 11). outbound.ts and client-drive.ts are real; WordPress,
// the Drive calls and the logins are mocked one level down, so the guard and the whose-login order
// (agency's own, then grey, else fail) are what the tests exercise.
import type { TenantDb } from '@/lib/tenant/db'
import type { ActionCtx } from '../executors/types'

// ---- tenant db: agency A owns chat1/m1 and its files; every other agency sees nothing ----
const FILE = { name: 'report.csv', mimeType: 'text/csv', data: Buffer.from('a,b') }
const tenantDb = (agencyId: string) => ({
  agentFile: { findFirst: jest.fn(async () => (agencyId === 'agA' ? FILE : null)) },
  agentChatMessage: { findFirst: jest.fn(async () => null) },
})
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (id: string) => tenantDb(id) }))

// ---- platform database: client -> agency, WordPress login ----
const blogConfig = jest.fn()
const clientRows: Record<string, { agencyId: string }> = {
  cA: { agencyId: 'agA' },
  cGrey: { agencyId: 'agGrey' },
  cNone: { agencyId: 'agNone' },
}
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { findUnique: (...a: unknown[]) => blogConfig(...a) },
    clientAccount: { findUnique: jest.fn(async (a: { where: { id: string } }) => clientRows[a.where.id] ?? null) },
    project: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn(async () => ({ kind: 'WHITE_LABEL' })) },
  },
}))
jest.mock('@/lib/blog/config', () => ({
  getBlogWpCreds: (c: { wpSiteUrl?: string; wpUsername?: string; wpAppPasswordEnc?: string | null }) =>
    c.wpSiteUrl && c.wpUsername && c.wpAppPasswordEnc ? { siteUrl: c.wpSiteUrl, username: c.wpUsername, appPassword: 'pw' } : null,
}))

// ---- WordPress ----
const wpCreateDraft = jest.fn()
const wpUpdateDraft = jest.fn()
jest.mock('@/lib/wordpress/client', () => ({
  ...jest.requireActual('@/lib/wordpress/client'),
  wpCreateDraft: (...a: unknown[]) => wpCreateDraft(...a),
  wpUpdateDraft: (...a: unknown[]) => wpUpdateDraft(...a),
}))

// ---- Drive logins (real client-drive.ts) ----
const logins: Record<string, 'own' | 'grey' | 'none'> = { agA: 'own', agGrey: 'grey', agNone: 'none' }
jest.mock('@/lib/agencies/google', () => ({
  resolveAgencyGoogle: jest.fn(async (agencyId: string) => {
    const { PlatformConnectionError } = jest.requireMock('@/lib/platform/connections')
    const l = logins[agencyId] ?? 'none'
    if (l === 'own') return { kind: 'AGENCY', accessToken: `own-${agencyId}`, accountEmail: null }
    if (l === 'grey') return { kind: 'GREY', accessToken: 'grey-token', accountEmail: null }
    throw new PlatformConnectionError('GOOGLE')
  }),
}))
jest.mock('@/lib/platform/google', () => ({ getPlatformGoogleToken: jest.fn(async () => 'grey-token') }))
jest.mock('@/lib/platform/connections', () => {
  class PlatformConnectionError extends Error {}
  return { PlatformConnectionError, getPlatformConnection: jest.fn(async () => null) }
})
jest.mock('@/lib/agencies/google-oauth', () => ({ googleClientFor: () => ({ id: 'id', secret: 'secret' }) }))
jest.mock('googleapis', () => {
  class OAuth2 {
    creds: { access_token?: string } = {}
    setCredentials(c: { access_token?: string }) {
      this.creds = c
    }
  }
  return { google: { auth: { OAuth2 }, drive: (o: { auth: OAuth2 }) => ({ token: o.auth.creds.access_token }) } }
})

// ---- Drive calls: each asks the real getClientDrive for the login, then "uploads" ----
const clientDriveRoot = jest.fn()
const used: string[] = []
const uploadReplace = jest.fn()
jest.mock('@/lib/blog/video/drive', () => {
  const { getClientDrive } = jest.requireActual('@/lib/platform/client-drive')
  return {
    GOOGLE_DOC: 'application/vnd.google-apps.document',
    clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
    ensureFolder: async (parent: string, name: string, owner: unknown, _p: boolean, opts?: { reason?: 'agent-deliverable' }) => {
      const d = await getClientDrive(owner, parent, opts)
      used.push((d.drive as unknown as { token: string }).token)
      return `${parent}/${name}`
    },
    uploadReplace: async (parent: string, name: string, mime: string, buf: Buffer, owner: unknown, opts: { reason?: 'agent-deliverable' } = {}) => {
      await getClientDrive(owner, parent, opts)
      uploadReplace(parent, name, mime, buf, owner, opts)
      return { id: (opts as { fileId?: string }).fileId ?? `file-${name}`, url: `https://drive.test/${name}` }
    },
    uploadStream: jest.fn(),
    trashFile: jest.fn(),
  }
})

import { ACTION_EXECUTORS } from '../executors'
import { wpDraftExecutor, wpUpdateDraftExecutor } from '../executors/wordpress'
import { driveSaveExecutor, googleDocExecutor } from '../executors/drive'
import { NO_DRIVE_FOLDER_MESSAGE } from '@/lib/blog/drive-delivery'
import { WpNotDraftError } from '@/lib/wordpress/client'

const NOW = new Date('2026-12-10T12:00:00Z')
const SITE = 'https://client.test'
const ENV = { ...process.env }

function ctxFor(agencyId: string, clientAccountId: string, payload: Record<string, unknown>, targetId: string | null = null, messageId: string | null = 'm1') {
  const proposal = { id: 'act1', clientAccountId, chatId: 'chat1', messageId, agentKey: 'content', targetId }
  const saveTarget = jest.fn(async (id: string) => {
    proposal.targetId = id
  })
  return { db: tenantDb(agencyId), agencyId, userId: 'u1', now: NOW, proposal, payload, approval: undefined, saveTarget } as unknown as ActionCtx<'wp_draft'> &
    ActionCtx<'wp_update_draft'> &
    ActionCtx<'drive_save'> &
    ActionCtx<'google_doc'> & { saveTarget: jest.Mock }
}
void (null as unknown as TenantDb)

beforeEach(() => {
  jest.clearAllMocks()
  used.length = 0
  process.env = { ...ENV, OUTBOUND_MODE: 'live' }
  delete process.env.AGENTS
  delete process.env.OUTBOUND_TEST_ALLOWLIST
  blogConfig.mockResolvedValue({ wpSiteUrl: SITE, wpUsername: 'u', wpAppPasswordEnc: 'enc' })
  wpCreateDraft.mockResolvedValue({ id: 77, editUrl: `${SITE}/wp-admin/post.php?post=77&action=edit` })
  wpUpdateDraft.mockResolvedValue({ id: 5, editUrl: `${SITE}/wp-admin/post.php?post=5&action=edit` })
  clientDriveRoot.mockImplementation(async (id: string) => (id === 'cNoFolder' ? null : `root-${id}`))
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())
afterAll(() => {
  process.env = ENV
})

it('registers the four executors', () => {
  expect(ACTION_EXECUTORS.wp_draft).toBe(wpDraftExecutor)
  expect(ACTION_EXECUTORS.wp_update_draft).toBe(wpUpdateDraftExecutor)
  expect(ACTION_EXECUTORS.drive_save).toBe(driveSaveExecutor)
  expect(ACTION_EXECUTORS.google_doc).toBe(googleDocExecutor)
})

describe('wp_draft', () => {
  const payload = { type: 'post', title: 'Roof costs', markdown: 'Hi **there**' }

  it('under off refuses, wpCreateDraft not called (even with AGENTS=on)', async () => {
    process.env.OUTBOUND_MODE = 'off'
    process.env.AGENTS = 'on'
    const ctx = ctxFor('agA', 'cA', payload)
    expect(await wpDraftExecutor.preflight(ctx)).toEqual({ error: 'Sending to WordPress is off right now.' })
    expect(wpCreateDraft).not.toHaveBeenCalled()
    expect(ctx.saveTarget).not.toHaveBeenCalled()
  })

  it('under test only an allowlisted site passes', async () => {
    process.env.OUTBOUND_MODE = 'test'
    process.env.OUTBOUND_TEST_ALLOWLIST = 'https://other.test'
    expect(await wpDraftExecutor.preflight(ctxFor('agA', 'cA', payload))).toEqual({ error: 'Sending to WordPress is off right now.' })
    process.env.OUTBOUND_TEST_ALLOWLIST = SITE
    expect(await wpDraftExecutor.preflight(ctxFor('agA', 'cA', payload))).toBeNull()
  })

  it('without a WordPress login points to Blog settings', async () => {
    blogConfig.mockResolvedValue(null)
    expect(await wpDraftExecutor.preflight(ctxFor('agA', 'cA', payload))).toEqual({ error: 'Add the WordPress login in Blog settings.' })
  })

  it('creates a draft, saves the id as the target and says to publish from WordPress', async () => {
    const ctx = ctxFor('agA', 'cA', payload)
    expect(await wpDraftExecutor.preflight(ctx)).toBeNull()
    expect(await wpDraftExecutor.execute(ctx)).toEqual({ ok: true, url: `${SITE}/wp-admin/post.php?post=77&action=edit`, note: 'Draft created. Publish it from WordPress.' })
    expect(ctx.saveTarget).toHaveBeenCalledWith('77')
    expect(wpCreateDraft).toHaveBeenCalledTimes(1)
  })

  it('approve again returns the existing draft', async () => {
    const ctx = ctxFor('agA', 'cA', payload, '77')
    expect(await wpDraftExecutor.execute(ctx)).toEqual({ ok: true, url: `${SITE}/wp-admin/post.php?post=77&action=edit`, note: 'Draft created. Publish it from WordPress.' })
    expect(wpCreateDraft).not.toHaveBeenCalled()
    expect(ctx.saveTarget).not.toHaveBeenCalled()
  })

  it('a WordPress failure is a fixed public text', async () => {
    wpCreateDraft.mockRejectedValue(new Error('WordPress 500: secret body'))
    const r = await wpDraftExecutor.execute(ctxFor('agA', 'cA', payload))
    expect(r).toEqual({ ok: false, error: 'Sending to WordPress failed. Check the WordPress login in Blog settings and try again.' })
  })
})

describe('wp_update_draft', () => {
  const payload = { wordpressPostId: '5', type: 'page', title: 'New title' }

  it('under off refuses and changes nothing', async () => {
    process.env.OUTBOUND_MODE = 'off'
    expect(await wpUpdateDraftExecutor.preflight(ctxFor('agA', 'cA', payload))).toEqual({ error: 'Sending to WordPress is off right now.' })
    expect(wpUpdateDraft).not.toHaveBeenCalled()
  })

  it('updates only the fields given', async () => {
    const r = await wpUpdateDraftExecutor.execute(ctxFor('agA', 'cA', payload))
    expect(r).toEqual({ ok: true, url: `${SITE}/wp-admin/post.php?post=5&action=edit`, note: 'Draft updated. Publish it from WordPress.' })
    expect(wpUpdateDraft.mock.calls[0][1]).toEqual({ type: 'page', id: '5', title: 'New title' })
  })

  it('a post that is not a draft any more is refused with the plain text', async () => {
    wpUpdateDraft.mockRejectedValue(new WpNotDraftError('publish'))
    expect(await wpUpdateDraftExecutor.execute(ctxFor('agA', 'cA', payload))).toEqual({
      ok: false,
      error: "Only drafts can be changed. This one isn't a draft any more.",
    })
  })
})

describe('drive_save', () => {
  const payload = { fileName: 'report.csv' }

  it('of an unknown file fails', async () => {
    const r = await driveSaveExecutor.execute(ctxFor('agA', 'cA', { fileName: 'nope.csv' }, null, null))
    expect(r).toEqual({ ok: false, error: "That file wasn't saved from the run." })
    expect(uploadReplace).not.toHaveBeenCalled()
  })

  it('under off without AGENTS=on is refused; with AGENTS=on it passes with agent-deliverable', async () => {
    process.env.OUTBOUND_MODE = 'off'
    expect(await driveSaveExecutor.preflight(ctxFor('agA', 'cA', payload))).toEqual({ error: 'Saving to Drive is off right now.' })
    process.env.AGENTS = 'on'
    const ctx = ctxFor('agA', 'cA', payload)
    expect(await driveSaveExecutor.preflight(ctx)).toBeNull()
    const r = await driveSaveExecutor.execute(ctx)
    expect(r).toMatchObject({ ok: true, url: 'https://drive.test/report.csv' })
    expect(uploadReplace.mock.calls[0][5]).toEqual({ reason: 'agent-deliverable' })
    expect(uploadReplace.mock.calls[0][1]).toBe('report.csv')
    expect(ctx.saveTarget).toHaveBeenCalledWith('file-report.csv')
  })

  it('uses the given folder, else a dated Files folder', async () => {
    await driveSaveExecutor.execute(ctxFor('agA', 'cA', { ...payload, folder: 'Reports' }))
    expect(uploadReplace.mock.calls[0][0]).toMatch(/\/Reports$/)
    await driveSaveExecutor.execute(ctxFor('agA', 'cA', payload))
    expect(uploadReplace.mock.calls[1][0]).toMatch(/\/2026-12-10 Files$/)
  })

  it('approve again replaces the same Drive file', async () => {
    await driveSaveExecutor.execute(ctxFor('agA', 'cA', payload, 'drive-file-9'))
    expect(uploadReplace.mock.calls[0][5]).toEqual({ reason: 'agent-deliverable', fileId: 'drive-file-9' })
  })

  it('a client with no Drive folder gets the folder message', async () => {
    expect(await driveSaveExecutor.preflight(ctxFor('agA', 'cNoFolder', payload))).toEqual({ error: NO_DRIVE_FOLDER_MESSAGE })
  })
})

describe('google_doc', () => {
  const payload = { title: 'Content plan', markdown: '# Plan' }

  it('approve again updates the same doc', async () => {
    process.env.OUTBOUND_MODE = 'off'
    process.env.AGENTS = 'on'
    const first = ctxFor('agA', 'cA', payload)
    expect(await googleDocExecutor.preflight(first)).toBeNull()
    await googleDocExecutor.execute(first)
    expect(uploadReplace.mock.calls[0][5]).toEqual({ convertTo: 'application/vnd.google-apps.document', reason: 'agent-deliverable' })
    expect(uploadReplace.mock.calls[0][0]).toMatch(/\/2026-12-10 Content plan$/)
    expect(first.saveTarget).toHaveBeenCalledWith('file-Content plan')

    const again = ctxFor('agA', 'cA', payload, 'doc-1')
    const r = await googleDocExecutor.execute(again)
    expect(r).toMatchObject({ ok: true, note: 'Google Doc saved to Drive.' })
    expect(uploadReplace.mock.calls[1][5]).toMatchObject({ fileId: 'doc-1', reason: 'agent-deliverable' })
  })

  it('under off without AGENTS=on is refused', async () => {
    process.env.OUTBOUND_MODE = 'off'
    expect(await googleDocExecutor.preflight(ctxFor('agA', 'cA', payload))).toEqual({ error: 'Saving to Drive is off right now.' })
  })
})

describe('two agencies', () => {
  const payload = { title: 'Plan', markdown: 'x' }

  it("agency A's own Drive login and a canary on grey both save; a canary with neither is refused", async () => {
    expect(await googleDocExecutor.preflight(ctxFor('agA', 'cA', payload))).toBeNull()
    expect(await googleDocExecutor.execute(ctxFor('agA', 'cA', payload))).toMatchObject({ ok: true })
    expect(await googleDocExecutor.execute(ctxFor('agGrey', 'cGrey', payload))).toMatchObject({ ok: true })
    expect(used).toContain('own-agA')
    expect(used).toContain('grey-token')

    // No folder for the client: refused before any login is touched.
    const before = used.length
    expect(await googleDocExecutor.preflight(ctxFor('agNone', 'cNoFolder', payload))).toEqual({ error: NO_DRIVE_FOLDER_MESSAGE })
    expect(used.length).toBe(before)
    // A folder but no login at all: the save fails with a plain text, nothing uploaded.
    const r = await googleDocExecutor.execute(ctxFor('agNone', 'cNone', payload))
    expect(r.ok).toBe(false)
    expect(uploadReplace).toHaveBeenCalledTimes(2)
  })

  it("agency B's db can't reach agency A's run file", async () => {
    clientRows.cB = { agencyId: 'agB' }
    logins.agB = 'grey'
    expect(await driveSaveExecutor.execute(ctxFor('agB', 'cB', { fileName: 'report.csv' }))).toEqual({ ok: false, error: "That file wasn't saved from the run." })
    expect(uploadReplace).not.toHaveBeenCalled()
    expect(await driveSaveExecutor.execute(ctxFor('agA', 'cA', { fileName: 'report.csv' }))).toMatchObject({ ok: true })
  })
})
