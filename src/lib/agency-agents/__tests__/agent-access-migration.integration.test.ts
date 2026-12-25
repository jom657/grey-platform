// The agent access migration (20261228000000_agent_access), run on rows as they were before it.
// Run with `npm run test:agent-access` (needs TENANT_TEST_DATABASE_URL, a platform_* database).
//
// SAFETY: the migration is already applied to the real tables, so this never touches them. One
// transaction makes a scratch schema with minimal copies of the tables, points search_path at
// that schema only, runs the real file, reads the result and always rolls back.
import { readFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { Client } from 'pg'
import { assertPlatformDatabase } from '@/lib/platform/db-guard'

const URL_ = process.env.TENANT_TEST_DATABASE_URL
const skipReason = URL_ ? '' : 'TENANT_TEST_DATABASE_URL is not set'
if (process.env.CI === 'true' && skipReason) throw new Error(`the agent access migration test must run in CI, but ${skipReason}`)
if (skipReason) console.warn(`[agent access migration] SKIPPED: ${skipReason}`)
const run = skipReason ? describe.skip : describe
jest.setTimeout(120_000) // the platform database is remote

const SQL = readFileSync(join(process.cwd(), 'prisma/migrations/20261228000000_agent_access/migration.sql'), 'utf8')

/** Only the columns the migration reads or changes, as they are before it. */
const TABLES_BEFORE = `
  CREATE TYPE "Role" AS ENUM ('ADMIN', 'MANAGER', 'MEMBER', 'CLIENT', 'AGENCY');
  CREATE TYPE "AgentProposalStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISMISSED', 'RUNNING', 'DONE', 'FAILED');
  CREATE TABLE "User" (id TEXT PRIMARY KEY, role "Role" NOT NULL);
  CREATE TABLE "AgentChat" (id TEXT PRIMARY KEY, "createdById" TEXT NOT NULL, "sidecarSessionId" TEXT);
  CREATE TABLE "AgentDeliverable" (id TEXT PRIMARY KEY, "chatId" TEXT NOT NULL);
  CREATE TABLE "AgentProposal" (id TEXT PRIMARY KEY, "chatId" TEXT NOT NULL, status "AgentProposalStatus" NOT NULL,
    "actionKind" TEXT, "finishedAt" TIMESTAMP(3));
  CREATE TABLE "AgentUsage" (id TEXT PRIMARY KEY);
`

const FINISHED = '2026-12-10 09:30:00'

const ROWS_BEFORE = `
  INSERT INTO "User" VALUES ('agencyUser', 'AGENCY'), ('admin', 'ADMIN');
  INSERT INTO "AgentChat" VALUES
    ('chatAgency', 'agencyUser', 'session-1'),
    ('chatAdmin', 'admin', 'session-2'),
    ('chatDeletedUser', 'gone', NULL);
  INSERT INTO "AgentDeliverable" VALUES
    ('dAgency', 'chatAgency'), ('dAdmin', 'chatAdmin'), ('dNoChat', 'deleted-chat');
  INSERT INTO "AgentProposal" VALUES
    ('pAgency', 'chatAgency', 'PENDING', NULL, NULL),
    ('pAdmin', 'chatAdmin', 'PENDING', NULL, NULL),
    ('pNoChat', 'deleted-chat', 'PENDING', NULL, NULL),
    ('gbp_post', 'chatAdmin', 'DONE', 'gbp_post', '${FINISHED}'),
    ('gbp_review_reply', 'chatAdmin', 'DONE', 'gbp_review_reply', '${FINISHED}'),
    ('social_post', 'chatAdmin', 'DONE', 'social_post', '${FINISHED}'),
    ('gbp_profile_update', 'chatAdmin', 'DONE', 'gbp_profile_update', '${FINISHED}'),
    ('wp_draft', 'chatAdmin', 'DONE', 'wp_draft', '${FINISHED}'),
    ('wp_update_draft', 'chatAdmin', 'DONE', 'wp_update_draft', '${FINISHED}'),
    ('seo_fix', 'chatAdmin', 'DONE', 'seo_fix', '${FINISHED}'),
    ('failed_post', 'chatAdmin', 'FAILED', 'gbp_post', '${FINISHED}');
  INSERT INTO "AgentUsage" VALUES ('u1');
`

type Row = Record<string, unknown>
type Result = { chats: Row[]; deliverables: Row[]; proposals: Row[]; usage: Row[]; accessColumns: Row[] }

async function migrateScratchCopy(): Promise<Result> {
  assertPlatformDatabase(URL_)
  // Either of these would reach past the scratch schema or the rollback.
  if (/\bpublic\b|\b(BEGIN|COMMIT)\b|search_path/i.test(SQL)) {
    throw new Error('The migration must not name the public schema, set search_path or end the transaction')
  }
  const schema = `agent_access_test_${randomBytes(4).toString('hex')}`
  const c = new Client({ connectionString: URL_ })
  await c.connect()
  try {
    await c.query('BEGIN')
    await c.query(`CREATE SCHEMA ${schema}`)
    await c.query(`SET LOCAL search_path TO ${schema}`)
    await c.query(TABLES_BEFORE)
    await c.query(ROWS_BEFORE)
    await c.query(SQL)
    const rows = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as Row[]
    return {
      chats: await rows('SELECT id, access, "sidecarSessionId" FROM "AgentChat"'),
      deliverables: await rows('SELECT id, access FROM "AgentDeliverable"'),
      proposals: await rows('SELECT id, access, "wentLiveAt"::text AS live FROM "AgentProposal"'),
      usage: await rows('SELECT "teamImages", "teamDataSpendUsd" FROM "AgentUsage"'),
      accessColumns: await rows(
        `SELECT table_name, is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = $1 AND column_name = 'access' ORDER BY table_name`,
        [schema],
      ),
    }
  } finally {
    await c.query('ROLLBACK').catch(() => {})
    await c.end() // closing the connection rolls back too
  }
}

run('agent access migration', () => {
  let after: Result
  beforeAll(async () => {
    after = await migrateScratchCopy()
  })

  const pick = (rows: Row[], column: string) => Object.fromEntries(rows.map((r) => [r.id, r[column]]))

  it('a chat made by an agency user becomes AGENCY', () => {
    expect(pick(after.chats, 'access')).toMatchObject({ chatAgency: 'AGENCY' })
  })

  it('a chat made by an admin, or by a deleted user, becomes TEAM', () => {
    expect(pick(after.chats, 'access')).toMatchObject({ chatAdmin: 'TEAM', chatDeletedUser: 'TEAM' })
  })

  it('work copies its chat; work without a chat becomes TEAM', () => {
    expect(pick(after.deliverables, 'access')).toEqual({ dAgency: 'AGENCY', dAdmin: 'TEAM', dNoChat: 'TEAM' })
    expect(pick(after.proposals, 'access')).toMatchObject({ pAgency: 'AGENCY', pAdmin: 'TEAM', pNoChat: 'TEAM' })
  })

  it('finished live team actions get wentLiveAt = finishedAt; drafts and SEO fixes do not', () => {
    expect(pick(after.proposals, 'live')).toEqual({
      pAgency: null,
      pAdmin: null,
      pNoChat: null,
      gbp_post: FINISHED,
      gbp_review_reply: FINISHED,
      social_post: FINISHED,
      gbp_profile_update: FINISHED,
      wp_draft: null,
      wp_update_draft: null,
      seo_fix: null,
      failed_post: null,
    })
  })

  it('every chat loses its sidecarSessionId', () => {
    expect(pick(after.chats, 'sidecarSessionId')).toEqual({ chatAgency: null, chatAdmin: null, chatDeletedUser: null })
  })

  it('access is required with no default, so a write that forgets it fails', () => {
    expect(after.accessColumns).toEqual(
      ['AgentChat', 'AgentDeliverable', 'AgentProposal'].map((table_name) => ({
        table_name,
        is_nullable: 'NO',
        column_default: null,
      })),
    )
  })

  it('existing usage rows start with no team images or team data spend', () => {
    expect(after.usage).toEqual([{ teamImages: 0, teamDataSpendUsd: 0 }])
  })
})
