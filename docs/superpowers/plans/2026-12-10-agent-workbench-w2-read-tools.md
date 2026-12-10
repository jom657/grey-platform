# Agent workbench W2: live read tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give agency agents seven live read tools on `/api/agent-mcp` (`gbp_read`, `gsc_query`, `ga4_report`, `drive_list`, `drive_read`, `keyword_data`, `serp_check`). They read the client's own accounts through the existing login resolvers, and keyword and SERP data come from the platform's DataForSEO account under a per-agency monthly dollar cap.

**Architecture:** Each tool is registered in a new `src/lib/agency-agents/mcp/*-tools.ts` file and wrapped by `server.ts` as today (one `AgentToolCall` row, no arguments or results). Every tool calls `assertClientInScope` first. Google reads reuse the analytics fetch layer (`resolveFetchLogin` + `FetchSession` for Search Console and GA4) and `src/lib/gbp/api.ts` (`resolveClientLogin` for Business Profile). Drive reads go through a new read-only module on top of `agencyDrive` (own login, then grey). Paid reads reserve their estimated cost against `AgentUsage.dataSpendUsd` before the call and settle the real cost after it. Large results come back as contract C1 file blocks (CSV) after a one-line text summary.

**Tech Stack:** Next.js 16, TypeScript strict, Prisma 7 + PostgreSQL, `@modelcontextprotocol/sdk`, zod, googleapis (Drive), Jest.

**Spec:** `docs/superpowers/specs/2026-12-10-agent-workbench-design.md` (§6.2, §7, §8a, §9). Shared contracts: `docs/superpowers/plans/2026-12-10-agent-workbench-roadmap.md` (C1). Earlier plan for this endpoint: `docs/superpowers/plans/2026-12-09-agency-agents-2-agent-mcp.md`. Rules: `.claude/rules/agency-agents.md`, `.claude/rules/analytics.md`, `.claude/rules/white-label.md`.

## Global Constraints

- **Workspace:** a new worktree `.claude/worktrees/agent-read-tools` on a new branch `feat/agent-read-tools` cut from `staging` (superpowers:using-git-worktrees). Its `node_modules` is a junction to the main checkout's, so never delete the worktree folder recursively. W3 starts after this branch is merged (both touch `src/lib/agency-agents/mcp/`).
- **Before any `npx prisma`, `npm test` or `npx jest`:** check that the worktree's `.env` has `DATABASE_URL` on `platform_dev` and `OUTBOUND_MODE=off`. If you can't confirm both, stop and ask.
- **Scope first:** every new tool's first line is `const scope = await assertClientInScope(ctx, clientAccountId); if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)`. A refused call makes no Google, Drive, DataForSEO or spend call.
- **Tenant reads:** client data (client rows, `ClientDataSourceId`, Drive root) is read through `tenantDb(ctx.token.agencyId)`. The only raw `prisma` reads are inside the existing resolvers (`resolveClientLogin`, `resolveFetchLogin`, `agencyDrive`) and the new spend helper (`AgentUsage`, `Agency`, `SystemSettings` are platform-only).
- **One login order:** Business Profile, Search Console and GA4 use `resolveClientLogin` (client login, then agency, then grey), directly or through `resolveFetchLogin`. Drive uses `agencyDrive(agencyId)`, which is `resolveAgencyGoogle` (agency, then grey). A BROKEN login fails and never falls to grey. Don't add another walk.
- **Feature gates:** the route already requires `tool:agents` + `agent:<key>` (`loadRunContext`). The resolvers add their own gates, which stay as they are: Business Profile needs `tool:gbp`, Search Console and GA4 need `tool:analytics` (both are on by default for new agencies). `keyword_data` and `serp_check` need only `tool:agents` plus the dollar cap.
- **Agent keys:** today's code registers every tool for every agent key (`server.ts` has no per-agent list), so all seven new tools go to `seo`, `content` and `ads`.
- **C1 file blocks:** `{ type: "resource", resource: { uri: "agent-file:///<name>", mimeType, blob: <base64> } }`. `<name>` is 1–100 characters of `[A-Za-z0-9._-]`, with no leading dot and no `..`. At most 25 MB decoded per file and 5 files per result. The first content block is always a one-line text summary. Tool descriptions say "saved to ./in/".
- **Inline size:** the JSON text of any tool result is at most `MAX_INLINE_CHARS` = 50,000 characters. Rows past that are cut, with a next-page marker.
- **What reaches the agent:** no tokens, no raw API bodies, no DataForSEO messages, no dollar figures. A Google 400 may pass on `googleErrorReason` cut to 200 characters. Nothing an agency can read (tool descriptions, errors, results) says Magnet, MagnetOS, Sonic, DataForSEO or SEO Utils. Google product names (Business Profile, Search Console, Google Analytics, Drive) are fine, since these are the client's own accounts.
- **OUTBOUND_MODE:** Google and Drive reads never call `assertOutboundAllowed` (they are reads, like the analytics fetchers and the GBP read calls in `api.ts`). No write helper is called. DataForSEO is a paid read and follows the map grids Run now precedent: it is allowed in any mode as long as `isDataForSeoConfigured()`. In practice that means only while agents run (`live`, or `AGENTS=on`).
- **Dollar cap (Jom, 2026-12-10):** `SystemSettings.agentDefaultMonthlyDataCapUsd` default **20**, override `Agency.agentMonthlyDataCapUsd` (null means the default), house agency (`kind` HOUSE) uncapped but still recorded. The month is the UTC month (`usageMonth`). The estimate is reserved before the call and the real cost is settled after it, on every call. The team edits the cap per agency on the portal Agents page usage card, like the run cap. The spend and the cap are shown to the team only.
- **Migrations:** write the new `migration.sql` with the Write tool (never PowerShell `Set-Content`). Run migrations only against `platform_*`.
- **Commits:** lowercase prefix (`feat(agents):`, `docs(agents):`), stage named files only, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **One login sees several clients' properties.** An agency's or the grey Google login can see every client's GSC site, GA property, GBP location and Drive folder. A `siteUrl`, `propertyId`, `locationId`, `folderId` or `fileId` that belongs to another client of the same agency (or another agency) must be refused before any read. Pinned by "refuses a site/property/location that isn't the client's" (Tasks 2–4) and "refuses a file under another client's folder" (Task 5).
2. **Two paid calls racing past the cap.** Two chats of one agency call `keyword_data` at the same moment with $0.05 left. Only one may reserve. Pinned by "only one of two reservations fits" (Task 6).
3. **A paid call that fails after its reservation.** A transport or HTTP error refunds the reservation. A timeout keeps the estimate (it may have been charged). A response settles its own `cost`. Pinned in Tasks 6 and 7.
4. **Big result sets without `exportCsv`.** A 250-row GSC answer with long page URLs, or a long Drive text file, never goes over 50,000 characters. It is cut, with `nextStartRow` / `nextOffset`. Pinned in Tasks 3 and 5.
5. **Bad ranges and names from the agent.** Reversed or future dates, a range that is too long, a GA4 metric that doesn't exist, an `orderBy` on a field that wasn't requested: each gets a readable tool error, with no Google call or with Google's reason only. Pinned in Tasks 1 and 4.

---

### Task 1: Live tool kit (C1 files, CSV, date ranges, sources, login refusals)

**Files:**
- Modify: `src/lib/agency-agents/mcp/tool-kit.ts`
- Create: `src/lib/agency-agents/mcp/live-kit.ts`
- Modify: `src/lib/analytics-store/fetch/types.ts` (store `reason` on `FetchHttpError`)
- Test: `src/lib/agency-agents/__tests__/mcp-tool-kit.test.ts`, `src/lib/agency-agents/__tests__/mcp-live-kit.test.ts`

**Interfaces:**
- Consumes: `tenantDb` (`src/lib/tenant/db`), `normalizeExternalId` (`src/lib/platform/data-source-ids`), `ClientLoginError` (`src/lib/platform/client-login`), `AgencyConnectionError`, `SourceAccessError`, `FetchQuotaError`, `Ga4QuotaExhaustedError`, `SourceRow`, `SourceKind`.
- Produces (tool-kit.ts):
  - `MAX_INLINE_CHARS = 50_000`, `AGENT_FILE_MAX_BYTES = 25 * 1024 * 1024`, `AGENT_FILE_MAX_COUNT = 5`
  - `type AgentFile = { name: string; mimeType: string; bytes: Buffer }`
  - `isAgentFileName(name: string): boolean`
  - `toAgentFileName(raw: string, fallback: string): string`: replaces each run of characters outside the set with one `-`, strips leading dots, collapses `..` to `.`, cuts to 100 characters while keeping the extension; a result with no letter or digit gives `fallback`
  - `fileResult(summary: string, files: AgentFile[], data?: unknown): { content: ToolContent[] }`: content is `[summary text, JSON text of data (only when given), ...resource blocks]`. Throws on a bad name, more than 5 files or a file over 25 MB (a programming error, so the server wrapper turns it into the generic tool error).
  - `toCsv(headers: string[], rows: (string | number | null)[][]): string`: RFC 4180 quoting (fields with `,` `"` CR or LF are quoted and `"` doubled), `\n` line ends, null as an empty field
  - `fitRows<T>(rows: T[], wrap: (rows: T[]) => unknown): { kept: T[]; cut: boolean }`: the longest prefix whose `JSON.stringify(wrap(prefix), null, 2)` is at most `MAX_INLINE_CHARS`
- Produces (live-kit.ts):
  - `type LiveService = 'GOOGLE_GBP' | 'GOOGLE_GSC' | 'GOOGLE_GA'`
  - `LIVE_LABEL: Record<LiveService, string>` = `{ GOOGLE_GBP: 'Business Profile', GOOGLE_GSC: 'Search Console', GOOGLE_GA: 'Google Analytics' }`
  - `parseDateRange(startDate: string, endDate: string, opts: { maxDays: number; today?: Date }): { startDate: string; endDate: string } | { error: string }`
  - `loginRefusal(service: LiveService, err: unknown): string | null` (null means not a login or access error, so the caller rethrows)
  - `clientSources(agencyId: string, clientAccountId: string, service: SourceKind): Promise<SourceRow[]>`
  - `pickSource(sources: SourceRow[], service: LiveService, wanted: string | undefined): SourceRow | { error: string }`

- [ ] **Step 1: Write the failing tests**

```ts
// mcp-tool-kit.test.ts
it('fileResult puts the summary first, then data, then a C1 resource block', () => {
  const r = fileResult('Search Console: 3 rows. Saved as CSV.', [{ name: 'gsc.csv', mimeType: 'text/csv', bytes: Buffer.from('a,b\n1,2\n') }], { rows: 3 })
  expect(r.content[0]).toEqual({ type: 'text', text: 'Search Console: 3 rows. Saved as CSV.' })
  expect(JSON.parse((r.content[1] as { text: string }).text)).toEqual({ rows: 3 })
  expect(r.content[2]).toEqual({ type: 'resource', resource: { uri: 'agent-file:///gsc.csv', mimeType: 'text/csv', blob: Buffer.from('a,b\n1,2\n').toString('base64') } })
})
it('fileResult refuses bad names, a sixth file and a file over 25 MB', () => {
  for (const name of ['.env', 'a/b.csv', '../x', 'a..b', '', 'x'.repeat(101)]) expect(() => fileResult('s', [{ name, mimeType: 'text/plain', bytes: Buffer.from('x') }])).toThrow()
  expect(() => fileResult('s', Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', bytes: Buffer.from('x') })))).toThrow()
  expect(() => fileResult('s', [{ name: 'big.bin', mimeType: 'application/octet-stream', bytes: Buffer.alloc(AGENT_FILE_MAX_BYTES + 1) }])).toThrow()
})
it('toAgentFileName makes a safe name or falls back', () => {
  expect(toAgentFileName('Q3 report (final).pdf', 'f.pdf')).toBe('Q3-report-final-.pdf')
  expect(toAgentFileName('..hidden', 'f.txt')).toBe('hidden')
  expect(toAgentFileName('///', 'drive-file-abc.bin')).toBe('drive-file-abc.bin')
})
it('toCsv quotes commas, quotes and new lines', () => {
  expect(toCsv(['q', 'n'], [['a,b', 1], ['say "hi"', null], ['x\ny', 2]])).toBe('q,n\n"a,b",1\n"say ""hi""",\n"x\ny",2\n')
})
it('fitRows keeps the longest prefix under the inline limit', () => {
  const rows = Array.from({ length: 300 }, () => ({ page: 'x'.repeat(400) }))
  const { kept, cut } = fitRows(rows, (r) => ({ rows: r }))
  expect(cut).toBe(true)
  expect(JSON.stringify({ rows: kept }, null, 2).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
})

// mcp-live-kit.test.ts
const today = new Date('2026-12-10T12:00:00Z')
it('parseDateRange accepts a valid range', () => expect(parseDateRange('2026-11-01', '2026-11-30', { maxDays: 486, today })).toEqual({ startDate: '2026-11-01', endDate: '2026-11-30' }))
it('parseDateRange refuses reversed, future, too long and malformed', () => {
  expect(parseDateRange('2026-11-30', '2026-11-01', { maxDays: 486, today })).toEqual({ error: 'The start date must be on or before the end date.' })
  expect(parseDateRange('2026-12-01', '2026-12-12', { maxDays: 486, today })).toEqual({ error: "The end date can't be in the future." })
  expect(parseDateRange('2024-01-01', '2026-11-30', { maxDays: 486, today })).toEqual({ error: 'The range can be at most 486 days.' })
  expect(parseDateRange('2026-11-1', '2026-11-30', { maxDays: 486, today })).toEqual({ error: 'Dates must be YYYY-MM-DD.' })
})
it('loginRefusal maps resolver errors to readable text', () => {
  expect(loginRefusal('GOOGLE_GBP', new ClientLoginError('feature_off', 'GOOGLE_GBP'))).toBe('Business Profile is off for this agency.')
  expect(loginRefusal('GOOGLE_GSC', new ClientLoginError('feature_off', 'GOOGLE_GSC'))).toBe('Analytics is off for this agency.')
  expect(loginRefusal('GOOGLE_GA', new ClientLoginError('not_connected', 'GOOGLE_GA'))).toBe("Google Analytics isn't connected for this client yet.")
  expect(loginRefusal('GOOGLE_GSC', new ClientLoginError('broken', 'GOOGLE_GSC', 'AGENCY'))).toBe('The Search Console login for this client needs to be reconnected.')
  expect(loginRefusal('GOOGLE_GBP', new AgencyConnectionError('GOOGLE_GBP', null))).toBe('The Business Profile login for this client needs to be reconnected.')
  expect(loginRefusal('GOOGLE_GSC', new SourceAccessError('GOOGLE_GSC', '403'))).toBe("The connected login can't read this client's Search Console. Check its access.")
  expect(loginRefusal('GOOGLE_GA', new FetchQuotaError('ga4', new Date(), 'x'))).toBe('Google Analytics is busy right now. Try again later.')
  expect(loginRefusal('GOOGLE_GA', new Error('boom'))).toBeNull()
})
it('clientSources reads through tenantDb(agencyId), active rows of that client only', async () => {
  await clientSources('agB', 'cB1', 'GOOGLE_GSC')
  expect(tenantCalls[0]).toEqual({ agencyId: 'agB', where: { service: 'GOOGLE_GSC', active: true, dataSource: { clientAccountId: 'cB1' } } })
})
it('pickSource: first source by default, the named one, or refuses an id that is not the client\'s', () => {
  expect(pickSource([], 'GOOGLE_GSC', undefined)).toEqual({ error: "Search Console isn't connected for this client yet." })
  expect(pickSource([gscA, gscB], 'GOOGLE_GSC', undefined)).toBe(gscA)
  expect(pickSource([gscA, gscB], 'GOOGLE_GSC', gscB.externalId)).toBe(gscB)
  expect(pickSource([gscA], 'GOOGLE_GSC', 'sc-domain:other.test')).toEqual({ error: "That Search Console site isn't one of this client's." })
})
```

`pickSource` refusal nouns: `GOOGLE_GSC` "Search Console site", `GOOGLE_GA` "Google Analytics property", `GOOGLE_GBP` "Business Profile". The `wanted` value goes through `normalizeExternalId(service, wanted)` before it is compared, so `properties/123` matches `123` and a bare GBP id matches `locations/<id>`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/agency-agents/__tests__/mcp-tool-kit.test.ts src/lib/agency-agents/__tests__/mcp-live-kit.test.ts`
Expected: FAIL (the exports don't exist yet)

- [ ] **Step 3: Implement the tool-kit additions and `live-kit.ts`**

`clientSources` runs `tenantDb(agencyId).clientDataSourceId.findMany({ where: { service, active: true, dataSource: { clientAccountId } }, select: { analyticsKey, service, externalId, timeZone, currency, active, linkStatus }, orderBy: { createdAt: 'asc' } })`. It maps each row to a `SourceRow` with `agencyId` and `clientAccountId` taken from the arguments (`analyticsKey` becomes `sourceId`). In `types.ts`, `FetchHttpError` gets `public readonly reason: string | null` (the value the constructor already computes), so Task 4 can show Google's reason without the raw body.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command. Expected: PASS. Also run `npx jest src/lib/analytics-store/fetch` to confirm the `FetchHttpError` change breaks nothing.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agency-agents/mcp/tool-kit.ts src/lib/agency-agents/mcp/live-kit.ts src/lib/analytics-store/fetch/types.ts src/lib/agency-agents/__tests__/mcp-tool-kit.test.ts src/lib/agency-agents/__tests__/mcp-live-kit.test.ts
git commit -m "feat(agents): tool kit for live reads (C1 files, CSV, ranges, sources)"
```

---

### Task 2: `gbp_read`

**Files:**
- Modify: `src/lib/gbp/api.ts`, `src/lib/gbp/types.ts`, `src/lib/gbp/parse.ts`
- Create: `src/lib/agency-agents/mcp/google-tools.ts`
- Modify: `src/lib/agency-agents/mcp/server.ts` (register `registerAgentGoogleTools`), `src/lib/agency-agents/chat-events.ts` (`TOOL_STATUS`)
- Test: `src/lib/gbp/__tests__/api-read.test.ts`, `src/lib/agency-agents/__tests__/mcp-google-tools.test.ts`, `src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 1 `clientSources`, `pickSource`, `loginRefusal`, `fitRows`. Existing `listClientLocations(clientAccountId)`, `listMedia(locationName)`, the `authed()` call path in `api.ts`.
- Produces (api.ts; each read passes `{ clientAccountId }` to `authed`, so the client's own resolved login is used and the location-to-owner lookup is skipped):
  - `getLocationProfile(clientAccountId: string, locationId: string): Promise<GbpLocationProfile>`: `GET ${INFO}/locations/{id}?readMask=name,title,categories,phoneNumbers,websiteUri,storefrontAddress,serviceArea,regularHours,specialHours,profile,openInfo,metadata,labels`
  - `getLocationAttributes(clientAccountId: string, locationId: string): Promise<{ name: string; values: unknown[] }[]>`: `GET ${INFO}/locations/{id}/attributes`
  - `fullLocationName(clientAccountId: string, locationId: string): Promise<string | null>`: the `accounts/{a}/locations/{id}` name from `listClientLocations`, null when the login can't see it
  - `listRecentReviews(clientAccountId: string, locationName: string, limit: number): Promise<{ reviews: GbpReview[]; averageRating: number | null; totalReviewCount: number | null }>`: v4 `reviews?pageSize=<limit ≤ 50>&orderBy=updateTime desc`, one page
  - `listLocalPosts(clientAccountId: string, locationName: string, limit: number): Promise<GbpLocalPost[]>`: v4 `localPosts?pageSize=<limit ≤ 20>`, one page
  - `listMedia(locationName, clientAccountId?)`: new optional second argument passed to `authed`
  - types: `GbpLocationProfile = { title; primaryCategory: string | null; additionalCategories: string[]; phone: string | null; website: string | null; address: string | null; serviceArea: string[]; regularHours: { day: string; open: string; close: string }[]; specialHours: { date: string; closed: boolean; open?: string; close?: string }[]; description: string | null; openStatus: string | null; mapsUri: string | null }`, `GbpLocalPost = { name; summary: string | null; topicType: string | null; state: string | null; createTime: string | null; searchUrl: string | null; callToAction: { actionType: string; url: string | null } | null }`
- Produces (google-tools.ts): `registerAgentGoogleTools(server: AgentToolServer, ctx: RunContext): void`. This task registers `gbp_read`, and Tasks 3 and 4 add theirs in the same file.

Tool `gbp_read`. Description: "Reads a client's live Google Business Profile: profile (categories, hours, attributes, description), recent reviews and replies, recent posts and their status, and the photo count." Input:

```ts
{ clientAccountId: clientId,
  locationId: z.string().min(1).max(64).optional(),
  include: z.array(z.enum(['profile', 'reviews', 'posts', 'photos'])).min(1).optional(), // default all four
  reviewsLimit: z.number().int().min(1).max(50).optional(),   // default 20
  postsLimit: z.number().int().min(1).max(20).optional() }    // default 10
```

Output (JSON): `{ location: { id, title }, locations?: { id, title }[] (only when the client has more than one), profile?: GbpLocationProfile & { attributes } | { error }, reviews?: { averageRating, totalReviewCount, items: { reviewId, reviewer, starRating, comment (cut to 2,000 chars), createTime, reply } [] } | { error }, posts?: GbpLocalPost[] | { error }, photos?: { count, capped: boolean } | { error } }`. `capped` is true at 500, the `listMedia` page cap. Flow: scope, then `clientSources(agencyId, scope.id, 'GOOGLE_GBP')`, then `pickSource`, then `fullLocationName` (null gives "The connected login can't see this Business Profile."), then the sections in parallel. A login error from any call (`loginRefusal` not null) fails the whole tool with that text. Any other error fails only its section with `{ error: "This part couldn't be read right now." }`, and the raw text goes to the server log.

- [ ] **Step 1: Write the failing tests**

```ts
// api-read.test.ts (mock fetch, resolveClientLogin, ownerOfExternalId, assertOutboundAllowed)
it('getLocationProfile uses the client\'s own resolved login, never the house agency', async () => {
  await getLocationProfile('cB1', '123')
  expect(resolveClientLogin).toHaveBeenCalledWith('cB1', 'GOOGLE_GBP')
  expect(ownerOfExternalId).not.toHaveBeenCalled()
  expect(fetchUrls[0]).toMatch(/mybusinessbusinessinformation\.googleapis\.com\/v1\/locations\/123\?readMask=.*categories.*regularHours/)
})
it('listRecentReviews returns the average and total from the same page', async () => {
  fetchJson({ reviews: [REVIEW], averageRating: 4.6, totalReviewCount: 87 })
  expect(await listRecentReviews('cB1', 'accounts/1/locations/123', 20)).toMatchObject({ averageRating: 4.6, totalReviewCount: 87, reviews: [{ reviewId: 'r1' }] })
})
it('reads never call the outbound guard', async () => {
  await Promise.all([getLocationProfile('cB1', '123'), getLocationAttributes('cB1', '123'), listLocalPosts('cB1', 'accounts/1/locations/123', 5)])
  expect(assertOutboundAllowed).not.toHaveBeenCalled()
})
it('parseLocationProfile maps hours, categories and address', () => {
  expect(parseLocationProfile(RAW_PROFILE)).toMatchObject({ primaryCategory: 'Roofing contractor', regularHours: [{ day: 'MONDAY', open: '08:00', close: '17:00' }] })
})

// mcp-google-tools.test.ts (gbp_read part; mock tenantDb with two agencies like mcp-data-tools.test.ts, mock '@/lib/gbp/api')
it('gbp_read: agency B token is refused agency A client by id, with no Google call', async () => {
  const r = await setup('agB', null).gbp_read({ clientAccountId: 'cM1' })
  expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  expect(getLocationProfile).not.toHaveBeenCalled()
})
it('gbp_read: refuses a location that is not one of the client\'s', async () => {
  const r = await setup('agB', null).gbp_read({ clientAccountId: 'cB1', locationId: '999' })
  expect(r.content[0].text).toBe("Error: That Business Profile isn't one of this client's.")
  expect(getLocationProfile).not.toHaveBeenCalled()
})
it('gbp_read: no GBP id gives "isn\'t connected"', async () => { /* client cB2 has no rows */ expect(text(r)).toBe("Error: Business Profile isn't connected for this client yet.") })
it('gbp_read: feature off and broken login come back as readable errors', async () => {
  getLocationProfile.mockRejectedValue(new ClientLoginError('broken', 'GOOGLE_GBP', 'AGENCY'))
  expect(text(await call())).toBe('Error: The Business Profile login for this client needs to be reconnected.')
})
it('gbp_read: one failing section keeps the others', async () => {
  listLocalPosts.mockRejectedValue(new Error('GBP GET 500: internal'))
  const b = body(await call())
  expect(b.posts).toEqual({ error: "This part couldn't be read right now." })
  expect(b.profile.title).toBe('Acme Roofing')
  expect(JSON.stringify(b)).not.toMatch(/internal/)
})
it('gbp_read: lists the locations when the client has more than one', async () => { expect(body(r).locations).toHaveLength(2) })
it('gbp_read: only the asked sections are read', async () => {
  await setup('agB', null).gbp_read({ clientAccountId: 'cB1', include: ['reviews'] })
  expect(getLocationProfile).not.toHaveBeenCalled(); expect(listRecentReviews).toHaveBeenCalledWith('cB1', 'accounts/9/locations/123', 20)
})
```

In `agent-mcp-server.test.ts`, add `gbp_read` to the expected tool list.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/gbp/__tests__/api-read.test.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement the api.ts helpers, the parser and types, `gbp_read`, the registration in `server.ts`, and `TOOL_STATUS.gbp_read = 'Reading the Business Profile…'`**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/gbp`. Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/gbp/api.ts src/lib/gbp/types.ts src/lib/gbp/parse.ts src/lib/gbp/__tests__/api-read.test.ts src/lib/agency-agents/mcp/google-tools.ts src/lib/agency-agents/mcp/server.ts src/lib/agency-agents/chat-events.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts
git commit -m "feat(agents): gbp_read live Business Profile tool"
```

---

### Task 3: `gsc_query`

**Files:**
- Modify: `src/lib/analytics-store/fetch/gsc.ts`
- Modify: `src/lib/agency-agents/mcp/google-tools.ts`, `src/lib/agency-agents/chat-events.ts`
- Test: `src/lib/analytics-store/fetch/__tests__/gsc-live.test.ts`, `src/lib/agency-agents/__tests__/mcp-google-tools.test.ts`, `agent-mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 1 (`clientSources`, `pickSource`, `parseDateRange`, `loginRefusal`, `fileResult`, `toCsv`, `fitRows`). Existing `queryUrl`, `googleJson`, `FetchSession`, `resolveFetchLogin` (`fetch/login.ts`: `tool:analytics` + `resolveClientLogin`).
- Produces (gsc.ts):
  - `GSC_LIVE_DIMENSIONS = ['query', 'page', 'country', 'device', 'date', 'searchAppearance'] as const`, `type GscDimension`
  - `type GscLiveParams = { startDate: string; endDate: string; dimensions: GscDimension[]; filters: { dimension: Exclude<GscDimension, 'date'>; operator: 'contains' | 'equals' | 'notContains' | 'notEquals' | 'includingRegex' | 'excludingRegex'; expression: string }[]; searchType: 'web' | 'image' | 'video' | 'news' | 'discover' | 'googleNews'; dataState: 'final' | 'all'; rowLimit: number; startRow: number }`
  - `gscLiveRequest(p: GscLiveParams): Record<string, unknown>`
  - `type GscLiveRow = Partial<Record<GscDimension, string>> & { clicks: number; impressions: number; ctr: number; position: number }`
  - `gscLiveQuery(source: SourceRow, login: FetchLogin, p: GscLiveParams): Promise<GscLiveRow[]>`: one request through `new FetchSession(source, login).call('gsc', …)`. Rows are mapped from `keys` into named dimensions, `ctr` rounded to 4 decimals and `position` to 1. Throws `UnexpectedShapeError` like `assertGscShape`.

Tool `gsc_query`. Description: "Live Search Console data for a client: queries, pages, countries, devices or dates over a date range, with filters. Up to 250 rows inline (page with startRow), or exportCsv for up to 25,000 rows saved to ./in/ as CSV." Input:

```ts
{ clientAccountId: clientId, siteUrl: z.string().min(1).max(300).optional(),
  startDate: z.string(), endDate: z.string(),
  dimensions: z.array(z.enum(GSC_LIVE_DIMENSIONS)).max(4).optional(),          // default ['query']
  filters: z.array(z.object({ dimension: z.enum([...without 'date']), operator: z.enum([...]), expression: z.string().min(1).max(500) })).max(5).optional(),
  searchType: z.enum([...]).optional(), dataState: z.enum(['final', 'all']).optional(),
  rowLimit: z.number().int().min(1).max(250).optional(),                         // default 100
  startRow: z.number().int().min(0).max(100_000).optional(),
  exportCsv: z.boolean().optional() }
```

Dates go through `parseDateRange(…, { maxDays: 486 })` (Search Console keeps 16 months). Inline output: `{ site, startDate, endDate, dimensions, rows, nextStartRow }`. `nextStartRow` is `startRow + rows.length` when Google returned a full `rowLimit` page or when `fitRows` cut rows, else null. With `exportCsv`, the tool asks for `rowLimit: 25000` from `startRow` and returns `fileResult('Search Console: <n> rows for <site>, <start> to <end>. Saved as CSV in ./in/.', [{ name: 'search-console-<start>-to-<end>.csv', mimeType: 'text/csv', bytes }], { site, rows: n, file: name, preview: first 10 rows })`. CSV columns are the requested dimensions in order, then `clicks,impressions,ctr,position`.

- [ ] **Step 1: Write the failing tests**

```ts
// gsc-live.test.ts
it('gscLiveRequest builds dimensions, an and-group of filters, type, dataState and paging', () => {
  expect(gscLiveRequest({ startDate: '2026-11-01', endDate: '2026-11-30', dimensions: ['query', 'page'], filters: [{ dimension: 'page', operator: 'contains', expression: '/roofing' }], searchType: 'web', dataState: 'all', rowLimit: 100, startRow: 200 }))
    .toEqual({ startDate: '2026-11-01', endDate: '2026-11-30', dimensions: ['query', 'page'], type: 'web', dataState: 'all', rowLimit: 100, startRow: 200, dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'page', operator: 'contains', expression: '/roofing' }] }] })
})
it('gscLiveRequest leaves out dimensionFilterGroups with no filters', () => { expect(gscLiveRequest({ ...P, filters: [] })).not.toHaveProperty('dimensionFilterGroups') })
it('gscLiveQuery names the keys and rounds ctr and position', async () => {
  googleJson.mockResolvedValue({ rows: [{ keys: ['roof repair', 'https://a.test/r'], clicks: 3, impressions: 40, ctr: 0.075123, position: 4.567 }], responseAggregationType: 'byPage' })
  expect(await gscLiveQuery(SOURCE, LOGIN, { ...P, dimensions: ['query', 'page'] })).toEqual([{ query: 'roof repair', page: 'https://a.test/r', clicks: 3, impressions: 40, ctr: 0.0751, position: 4.6 }])
})

// mcp-google-tools.test.ts (gsc_query part; mock resolveFetchLogin and gscLiveQuery)
it('gsc_query: agency B token is refused agency A client by id, with no login resolved', async () => { expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`); expect(resolveFetchLogin).not.toHaveBeenCalled() })
it('gsc_query: client-level token can\'t name another client of its own agency', async () => { expect(text(await setup('agency_magnet', 'cM1').gsc_query({ clientAccountId: 'cM2', ...R }))).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`) })
it('gsc_query: refuses a site that isn\'t the client\'s', async () => { expect(text(r)).toBe("Error: That Search Console site isn't one of this client's."); expect(gscLiveQuery).not.toHaveBeenCalled() })
it('gsc_query: bad range is refused before any call', async () => { expect(text(await call({ startDate: '2026-11-30', endDate: '2026-11-01' }))).toBe('Error: The start date must be on or before the end date.'); expect(resolveFetchLogin).not.toHaveBeenCalled() })
it('gsc_query: feature off reads as a tool error', async () => { resolveFetchLogin.mockRejectedValue(new ClientLoginError('feature_off', 'GOOGLE_GSC')); expect(text(await call())).toBe('Error: Analytics is off for this agency.') })
it('gsc_query: a full page sets nextStartRow', async () => { gscLiveQuery.mockResolvedValue(rows(100)); expect(body(await call({ rowLimit: 100, startRow: 0 })).nextStartRow).toBe(100) })
it('gsc_query: long rows are cut under the inline limit with nextStartRow', async () => {
  gscLiveQuery.mockResolvedValue(rows(250, { page: 'https://a.test/' + 'x'.repeat(400) }))
  const r = await call({ rowLimit: 250, dimensions: ['page'] })
  expect(r.content[0].text.length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
  expect(body(r).nextStartRow).toBe(body(r).rows.length)
})
it('gsc_query: exportCsv returns a summary, then the CSV as a C1 block', async () => {
  gscLiveQuery.mockResolvedValue(rows(3))
  const r = await call({ exportCsv: true, startDate: '2026-11-01', endDate: '2026-11-30' })
  expect(gscLiveQuery.mock.calls[0][2]).toMatchObject({ rowLimit: 25000 })
  expect(r.content[0].text).toMatch(/^Search Console: 3 rows .* Saved as CSV in \.\/in\/\.$/)
  const res = r.content.at(-1) as { type: string; resource: { uri: string; mimeType: string; blob: string } }
  expect(res.resource).toMatchObject({ uri: 'agent-file:///search-console-2026-11-01-to-2026-11-30.csv', mimeType: 'text/csv' })
  expect(Buffer.from(res.resource.blob, 'base64').toString().split('\n')[0]).toBe('query,clicks,impressions,ctr,position')
})
```

Add `gsc_query` to the server test's tool list.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/analytics-store/fetch/__tests__/gsc-live.test.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement the gsc.ts helpers and `gsc_query`, plus `TOOL_STATUS.gsc_query = 'Checking Search Console…'`**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/analytics-store/fetch`. Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/analytics-store/fetch/gsc.ts src/lib/analytics-store/fetch/__tests__/gsc-live.test.ts src/lib/agency-agents/mcp/google-tools.ts src/lib/agency-agents/chat-events.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts
git commit -m "feat(agents): gsc_query live Search Console tool"
```

---

### Task 4: `ga4_report`

**Files:**
- Modify: `src/lib/analytics-store/fetch/ga4.ts`
- Modify: `src/lib/agency-agents/mcp/google-tools.ts`, `src/lib/agency-agents/chat-events.ts`
- Test: `src/lib/analytics-store/fetch/__tests__/ga4-live.test.ts`, `mcp-google-tools.test.ts`, `agent-mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 3's pattern. Existing `runReportUrl`, `assertGa4Shape`, `rateLimiter.noteGa4Quota`, `FetchSession`, `resolveFetchLogin`, `FetchHttpError.reason` (Task 1).
- Produces (ga4.ts):
  - `type Ga4LiveParams = { startDate: string; endDate: string; metrics: string[]; dimensions: string[]; filter?: { dimension: string; matchType: 'EXACT' | 'CONTAINS' | 'BEGINS_WITH' | 'ENDS_WITH' | 'FULL_REGEXP'; value: string }; orderBy?: { field: string; desc: boolean }; limit: number; offset: number }`
  - `ga4LiveRequest(p: Ga4LiveParams): Record<string, unknown>`: `dateRanges`, `metrics`/`dimensions` as `{ name }`, `dimensionFilter: { filter: { fieldName, stringFilter: { matchType, value } } }`, `orderBys` (a metric `orderBy.field` gives `{ metric: { metricName } }`, a dimension gives `{ dimension: { dimensionName } }`; with no orderBy, the first metric descending), `limit`, `offset`, `returnPropertyQuota: true`
  - `ga4LiveReport(source: SourceRow, login: FetchLogin, p: Ga4LiveParams): Promise<{ rows: Record<string, string | number>[]; rowCount: number; sampled: boolean; thresholded: boolean }>`: one `session.call('ga4', …)`, then `noteGa4Quota(propertyId, r.propertyQuota)`. Dimension values stay strings and metric values become numbers.

Tool `ga4_report`. Description: "Live Google Analytics 4 report for a client: any GA4 metrics and dimensions over a date range, with one optional filter. Up to 250 rows inline (page with offset), or exportCsv for up to 10,000 rows saved to ./in/ as CSV." Input: `propertyId?` (max 64), `startDate`, `endDate` (`maxDays: 548`), `metrics` (1–10), `dimensions` (0–9, default []), each name matching `/^[A-Za-z][A-Za-z0-9_:]{0,99}$/`, `filter?` (value 1–500), `orderBy?` (`field` must be one of the requested metrics or dimensions, else "orderBy must name one of the requested metrics or dimensions."), `limit` 1–250 (default 100), `offset` 0–100,000, `exportCsv?` (limit 10,000). Output `{ property, startDate, endDate, dimensions, metrics, rows, rowCount, nextOffset, sampled, thresholded }`, where `nextOffset = offset + rows.length` while that is below `rowCount` (or rows were cut). The CSV file is `google-analytics-<start>-to-<end>.csv` (dimensions, then metrics, as columns), with the summary first like Task 3. A `FetchHttpError` with status 400 gives `Google Analytics rejected the report: <reason cut to 200 chars>`, or `Google Analytics rejected the report. Check the metric and dimension names.` when there is no reason. Login and quota errors go through `loginRefusal`.

- [ ] **Step 1: Write the failing tests**

```ts
// ga4-live.test.ts
it('ga4LiveRequest builds metrics, dimensions, a string filter, a metric orderBy and paging', () => {
  expect(ga4LiveRequest({ startDate: '2026-11-01', endDate: '2026-11-30', metrics: ['sessions'], dimensions: ['sessionSource'], filter: { dimension: 'country', matchType: 'EXACT', value: 'United States' }, orderBy: { field: 'sessions', desc: true }, limit: 50, offset: 100 }))
    .toEqual({ dateRanges: [{ startDate: '2026-11-01', endDate: '2026-11-30' }], metrics: [{ name: 'sessions' }], dimensions: [{ name: 'sessionSource' }], dimensionFilter: { filter: { fieldName: 'country', stringFilter: { matchType: 'EXACT', value: 'United States' } } }, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 50, offset: 100, returnPropertyQuota: true })
})
it('ga4LiveRequest orders by the first metric descending by default', () => { expect(ga4LiveRequest({ ...P, orderBy: undefined }).orderBys).toEqual([{ metric: { metricName: 'sessions' }, desc: true }]) })
it('ga4LiveReport maps rows, rowCount and flags, and notes the property quota', async () => {
  googleJson.mockResolvedValue({ dimensionHeaders: [{ name: 'sessionSource' }], metricHeaders: [{ name: 'sessions' }], rows: [{ dimensionValues: [{ value: 'google' }], metricValues: [{ value: '42' }] }], rowCount: 1, metadata: { subjectToThresholding: true }, propertyQuota: Q })
  expect(await ga4LiveReport(SOURCE, LOGIN, P)).toEqual({ rows: [{ sessionSource: 'google', sessions: 42 }], rowCount: 1, sampled: false, thresholded: true })
  expect(noteGa4Quota).toHaveBeenCalledWith(SOURCE.externalId, Q)
})

// mcp-google-tools.test.ts (ga4_report part)
it('ga4_report: agency B token is refused agency A client by id', async () => { expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`) })
it('ga4_report: refuses a property that isn\'t the client\'s', async () => { expect(text(r)).toBe("Error: That Google Analytics property isn't one of this client's.") })
it('ga4_report: refuses an orderBy on a field that wasn\'t requested, before any call', async () => { expect(text(await call({ metrics: ['sessions'], orderBy: { field: 'totalUsers', desc: true } }))).toBe('Error: orderBy must name one of the requested metrics or dimensions.'); expect(ga4LiveReport).not.toHaveBeenCalled() })
it('ga4_report: a 400 shows Google\'s reason only, never the raw body', async () => {
  ga4LiveReport.mockRejectedValue(Object.assign(new FetchHttpError(400, 'GA4', '{"error":{"message":"Field fooBar is not a valid metric."}}'), { reason: 'Field fooBar is not a valid metric.' }))
  const t = text(await call({ metrics: ['fooBar'] }))
  expect(t).toBe('Error: Google Analytics rejected the report: Field fooBar is not a valid metric.')
  expect(t).not.toMatch(/\{"error"/)
})
it('ga4_report: nextOffset while rows remain', async () => { ga4LiveReport.mockResolvedValue({ rows: rows(100), rowCount: 340, sampled: false, thresholded: false }); expect(body(await call({ limit: 100, offset: 0 })).nextOffset).toBe(100) })
it('ga4_report: exportCsv returns summary first and a CSV C1 block named for the range', async () => { /* as gsc */ })
it('ga4_report: quota spent reads as busy', async () => { ga4LiveReport.mockRejectedValue(new Ga4QuotaExhaustedError(/* … */)); expect(text(await call())).toBe('Error: Google Analytics is busy right now. Try again later.') })
```

Add `ga4_report` to the server test's tool list.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/analytics-store/fetch/__tests__/ga4-live.test.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement the ga4.ts helpers and `ga4_report`, plus `TOOL_STATUS.ga4_report = 'Checking Google Analytics…'`**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/analytics-store/fetch`. Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/analytics-store/fetch/ga4.ts src/lib/analytics-store/fetch/__tests__/ga4-live.test.ts src/lib/agency-agents/mcp/google-tools.ts src/lib/agency-agents/chat-events.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts
git commit -m "feat(agents): ga4_report live Google Analytics tool"
```

---

### Task 5: `drive_list` and `drive_read`

**Files:**
- Create: `src/lib/platform/client-drive-read.ts`
- Modify: `src/lib/blog/video/drive.ts` (export the pure `driveRootOf`; `clientDriveRoot` uses it)
- Create: `src/lib/agency-agents/mcp/drive-tools.ts`
- Modify: `server.ts`, `chat-events.ts`
- Test: `src/lib/platform/__tests__/client-drive-read.test.ts`, `src/lib/agency-agents/__tests__/mcp-drive-tools.test.ts`, `agent-mcp-server.test.ts`

**Interfaces:**
- Consumes: `agencyDrive(agencyId)` and `DriveAccountError` (`src/lib/platform/client-drive.ts`), `extractFolderIdFromUrl`, Task 1 (`fileResult`, `toAgentFileName`, `fitRows`, `MAX_INLINE_CHARS`).
- Produces (client-drive-read.ts). It is read only: it never exports the Drive client and never calls `assertOutboundAllowed`.
  - `driveRootOf(row: { clientDrive: string | null; project: { googleDriveFolderId: string | null } | null }): string | null` (lives in `blog/video/drive.ts`, shared with `clientDriveRoot`)
  - `clientDriveRootFor(agencyId: string, clientAccountId: string): Promise<string | null>`: `tenantDb(agencyId).clientAccount.findFirst({ where: { id }, select: { clientDrive: true, project: { select: { googleDriveFolderId: true } } } })`, then `driveRootOf`
  - `class DriveOutsideRootError extends Error` (outside the root, missing, trashed or not visible: one error so ids can't be probed), `class DriveTooLargeError extends Error`
  - `type DriveEntry = { id: string; name: string; mimeType: string; size: number | null; modifiedTime: string | null; isFolder: boolean }`
  - `listClientDriveFolder(agencyId: string, rootId: string, folderId: string, opts: { pageToken?: string; pageSize: number }): Promise<{ entries: DriveEntry[]; nextPageToken: string | null }>`
  - `readClientDriveFile(agencyId: string, rootId: string, fileId: string, opts: { sheetFormat: 'csv' | 'xlsx' }): Promise<{ name: string; mimeType: string; text: string | null; bytes: Buffer | null }>`
  - Ancestry rule: `files.get({ fileId, fields: 'id,name,mimeType,size,parents,trashed,modifiedTime', supportsAllDrives: true })`, then walk `parents[0]` upward until `rootId`, at most 12 levels. Not reached, trashed or a 404 gives `DriveOutsideRootError`. `folderId === rootId` is in scope.
  - Read rule: Google Docs and Slides use `files.export` as `text/plain`. Sheets use `text/csv` (first tab only) or, with `xlsx`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` as bytes. `text/*`, `application/json`, `application/xml` and `application/csv` use `alt=media` as text. Anything else uses `alt=media` as bytes. `size` over 25 MB gives `DriveTooLargeError` before any download. Folders give `DriveOutsideRootError` from `readClientDriveFile` (the tool says "use drive_list").

Tool `drive_list`. Description: "Lists a folder in the client's Drive folder (default: the client's top folder). Only files the platform created or saved for this client are visible." Input `{ clientAccountId, folderId?: z.string().min(1).max(128), pageToken?: z.string().max(1000), pageSize?: 1–100 (default 50) }`. Output `{ folderId, entries, nextPageToken }`.

Tool `drive_read`. Description: "Reads one file from the client's Drive folder. Docs as text, Sheets as CSV (first tab) or xlsx, text files inline (page with offset). PDFs, images, xlsx and long text are saved to ./in/." Input `{ clientAccountId, fileId: z.string().min(1).max(128), offset?: z.number().int().min(0), sheetFormat?: z.enum(['csv', 'xlsx']) }`. Text up to 200,000 characters comes back inline as `{ name, mimeType, text, nextOffset }`. `text` is `slice(offset, offset + DRIVE_TEXT_PAGE)` with `DRIVE_TEXT_PAGE = 45_000` (exported). If JSON escaping still pushes the result over `MAX_INLINE_CHARS`, the slice is halved until it fits. `nextOffset` is `offset + text.length`, or null at the end. Longer text and all bytes come back as `fileResult('<name>: <size> bytes. Saved in ./in/.', [{ name: toAgentFileName(name, 'drive-file-<first 8 of id>.<ext>'), … }], { name, mimeType, size })`.

Errors: no root gives "This client has no Drive folder yet." `DriveOutsideRootError` gives "That file isn't in this client's Drive folder." (`drive_list`: "That folder isn't in this client's Drive folder."). `DriveTooLargeError` gives "That file is too large to read (over 25 MB)." A `DriveAccountError` with `account === 'agency'` gives "The agency's Drive login needs to be reconnected." Any other `DriveAccountError` gives "Drive isn't connected for this agency." Other errors throw, and the wrapper turns them into the generic error.

- [ ] **Step 1: Write the failing tests**

```ts
// client-drive-read.test.ts (mock agencyDrive with a fake drive whose files.get / list / export / get(alt=media) read a tree:
//   ROOT_B1 (client cB1) ⊃ F1 ⊃ doc1; ROOT_B2 (client cB2) ⊃ other1)
it('reads the root through tenantDb(agencyId)', async () => { await clientDriveRootFor('agB', 'cB1'); expect(tenantCalls[0].agencyId).toBe('agB') })
it('lists a subfolder of the root', async () => { expect((await listClientDriveFolder('agB', 'ROOT_B1', 'F1', { pageSize: 50 })).entries.map((e) => e.id)).toEqual(['doc1']) })
it('refuses a file under another client\'s folder on the same login', async () => { await expect(readClientDriveFile('agB', 'ROOT_B1', 'other1', { sheetFormat: 'csv' })).rejects.toBeInstanceOf(DriveOutsideRootError) })
it('refuses trashed, missing (404) and too-deep files the same way', async () => { /* each rejects DriveOutsideRootError */ })
it('exports a Google Sheet as CSV and as xlsx bytes', async () => {
  expect(await readClientDriveFile('agB', 'ROOT_B1', 'sheet1', { sheetFormat: 'csv' })).toMatchObject({ mimeType: 'text/csv', text: 'a,b\n1,2\n', bytes: null })
  expect((await readClientDriveFile('agB', 'ROOT_B1', 'sheet1', { sheetFormat: 'xlsx' })).bytes).toBeInstanceOf(Buffer)
})
it('refuses a file over 25 MB before downloading', async () => { await expect(readClientDriveFile('agB', 'ROOT_B1', 'big', OPTS)).rejects.toBeInstanceOf(DriveTooLargeError); expect(mediaCalls).toHaveLength(0) })
it('never calls the outbound guard', async () => { expect(assertOutboundAllowed).not.toHaveBeenCalled(); expect(outboundAllowed).not.toHaveBeenCalled() })

// mcp-drive-tools.test.ts (mock client-drive-read)
it('drive_list: agency B token is refused agency A client by id, with no Drive call', async () => { expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`); expect(listClientDriveFolder).not.toHaveBeenCalled() })
it('drive_read: agency B token is refused agency A client by id', async () => { /* same */ })
it('drive_list: no folderId lists the client root', async () => { await call(); expect(listClientDriveFolder).toHaveBeenCalledWith('agB', 'ROOT_B1', 'ROOT_B1', { pageToken: undefined, pageSize: 50 }) })
it('drive_list: client with no root', async () => { expect(text(r)).toBe('Error: This client has no Drive folder yet.') })
it('drive_read: outside root reads as one refusal', async () => { readClientDriveFile.mockRejectedValue(new DriveOutsideRootError()); expect(text(r)).toBe("Error: That file isn't in this client's Drive folder.") })
it('drive_read: long text is paged with nextOffset and stays under the inline limit', async () => {
  readClientDriveFile.mockResolvedValue({ name: 'notes.txt', mimeType: 'text/plain', text: 'x'.repeat(120_000), bytes: null })
  const r = await call({ offset: 0 }); expect(body(r).nextOffset).toBe(DRIVE_TEXT_PAGE); expect(r.content[0].text.length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
})
it('drive_read: text full of quotes and new lines still fits the inline limit', async () => {
  readClientDriveFile.mockResolvedValue({ name: 'q.txt', mimeType: 'text/plain', text: '"\n'.repeat(60_000), bytes: null })
  const r = await call(); expect(r.content[0].text.length).toBeLessThanOrEqual(MAX_INLINE_CHARS); expect(body(r).nextOffset).toBe(body(r).text.length)
})
it('drive_read: text over 200,000 characters comes back as a file', async () => { /* last block is a resource, first block the summary */ })
it('drive_read: a PDF comes back as a C1 block with a safe name, summary first', async () => {
  readClientDriveFile.mockResolvedValue({ name: 'Audit (Nov).pdf', mimeType: 'application/pdf', text: null, bytes: Buffer.from('%PDF') })
  const r = await call()
  expect(r.content[0].text).toBe('Audit (Nov).pdf: 4 bytes. Saved in ./in/.')
  expect((r.content.at(-1) as { resource: { uri: string } }).resource.uri).toBe('agent-file:///Audit-Nov-.pdf')
})
it('drive_read: broken agency Drive login and no Drive read as readable errors', async () => { /* two DriveAccountError cases */ })
```

Add `drive_list` and `drive_read` to the server test's tool list.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/platform/__tests__/client-drive-read.test.ts src/lib/agency-agents/__tests__/mcp-drive-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `client-drive-read.ts`, `driveRootOf`, `drive-tools.ts`, the registration in `server.ts`, and `TOOL_STATUS` (`drive_list: 'Looking in Drive…'`, `drive_read: 'Reading a Drive file…'`)**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/blog src/lib/agency-agents`. Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/platform/client-drive-read.ts src/lib/platform/__tests__/client-drive-read.test.ts src/lib/blog/video/drive.ts src/lib/agency-agents/mcp/drive-tools.ts src/lib/agency-agents/mcp/server.ts src/lib/agency-agents/chat-events.ts src/lib/agency-agents/__tests__/mcp-drive-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts
git commit -m "feat(agents): drive_list and drive_read within the client's Drive folder"
```

---

### Task 6: Per-agency keyword data cap (schema, spend helper, team action)

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261224000000_agent_data_spend/migration.sql`
- Create: `src/lib/agency-agents/data-spend.ts`
- Modify: `src/actions/agency-agents-admin.ts`
- Modify: `.claude/rules/database.md` (one line for the three new columns)
- Test: `src/lib/agency-agents/__tests__/data-spend.test.ts`, `src/actions/__tests__/agency-agents-admin.test.ts`

**Interfaces:**
- Consumes: `usageMonth` (`src/lib/agency-agents/usage.ts`), `prisma`.
- Produces:
  - Schema: `Agency.agentMonthlyDataCapUsd Float?` (comment: "Keyword/SERP data dollars per month; null = SystemSettings.agentDefaultMonthlyDataCapUsd"), `SystemSettings.agentDefaultMonthlyDataCapUsd Float @default(20)`, `AgentUsage.dataSpendUsd Float @default(0)`
  - `DATA_CAP_REACHED = "This month's keyword data limit for your agency has been reached."`
  - `dataCapFor(agencyId: string): Promise<{ capUsd: number | null }>`: HOUSE gives null. The override is used when set. An unknown agency or no override gives the default (fails closed, like `capFor`).
  - `reserveDataSpend(agencyId: string, estimateUsd: number, now?: Date): Promise<{ ok: true } | { ok: false; error: string }>`
  - `settleDataSpend(agencyId: string, reservedUsd: number, actualUsd: number, now?: Date): Promise<void>`: adds `round6(actual - reserved)`. An `actualUsd` that is not finite or is negative counts as `reservedUsd` (nothing changes).
  - `agencyDataSpend(agencyId: string, now?: Date): Promise<{ usd: number; capUsd: number | null }>` (`usd` rounded to cents)
  - `setAgencyAgentDataCap(agencyId: string, capUsd: number | null): Promise<{ ok: true } | { error: string }>`: ADMIN or MANAGER. The cap is 0–1000 with at most two decimals, else `'The cap must be a dollar amount from 0 to 1000'`. Revalidates `/portal/agents` and `/admin/agencies`.

The reservation must be atomic across chats, so it is a conditional update, not a read followed by a write:

```ts
// reserveDataSpend
const month = usageMonth(now)
await prisma.agentUsage.upsert({ where: { agencyId_month: { agencyId, month } }, create: { agencyId, month, runs: 0, runSeconds: 0 }, update: {} })
const { capUsd } = await dataCapFor(agencyId)
const est = round6(estimateUsd)
if (capUsd === null) {
  await prisma.agentUsage.update({ where: { agencyId_month: { agencyId, month } }, data: { dataSpendUsd: { increment: est } } })
  return { ok: true }
}
const { count } = await prisma.agentUsage.updateMany({
  where: { agencyId, month, dataSpendUsd: { lte: round6(capUsd - est) } },
  data: { dataSpendUsd: { increment: est } },
})
return count === 1 ? { ok: true } : { ok: false, error: DATA_CAP_REACHED }
```

Migration (Write tool):

```sql
ALTER TABLE "Agency" ADD COLUMN "agentMonthlyDataCapUsd" DOUBLE PRECISION;
ALTER TABLE "SystemSettings" ADD COLUMN "agentDefaultMonthlyDataCapUsd" DOUBLE PRECISION NOT NULL DEFAULT 20;
ALTER TABLE "AgentUsage" ADD COLUMN "dataSpendUsd" DOUBLE PRECISION NOT NULL DEFAULT 0;
```

- [ ] **Step 1: Write the failing tests**

```ts
// data-spend.test.ts (prisma mock whose agentUsage.updateMany applies the `lte` condition to an in-memory row)
it('default cap is 20 when the agency has no override', async () => { expect(await dataCapFor('agB')).toEqual({ capUsd: 20 }) })
it('uses the agency override, including 0', async () => { /* override 5 → 5; override 0 → 0 */ })
it('house agency is uncapped but its spend is recorded', async () => {
  expect(await reserveDataSpend('agency_magnet', 0.075)).toEqual({ ok: true })
  expect(row('agency_magnet').dataSpendUsd).toBeCloseTo(0.075)
})
it('unknown agency gets the default cap, not unlimited', async () => { expect(await dataCapFor('nope')).toEqual({ capUsd: 20 }) })
it('refuses a reservation that would pass the cap', async () => { setSpend('agB', 19.95); expect(await reserveDataSpend('agB', 0.075)).toEqual({ ok: false, error: DATA_CAP_REACHED }); expect(row('agB').dataSpendUsd).toBe(19.95) })
it('a cap of 0 refuses every paid call', async () => { /* override 0 → refused */ })
it('only one of two reservations fits the last of the cap', async () => {
  setSpend('agB', 19.9)
  const r = await Promise.all([reserveDataSpend('agB', 0.075), reserveDataSpend('agB', 0.075)])
  expect(r.filter((x) => x.ok)).toHaveLength(1)
  expect(row('agB').dataSpendUsd).toBeCloseTo(19.975)
})
it('settle replaces the estimate with the real cost', async () => { await reserveDataSpend('agB', 0.075); await settleDataSpend('agB', 0.075, 0.05); expect(row('agB').dataSpendUsd).toBeCloseTo(0.05) })
it('settle with 0 refunds the reservation; a bad actual keeps it', async () => { /* 0 → back to start; NaN → unchanged */ })
it('agencyDataSpend rounds to cents and returns the cap', async () => { setSpend('agB', 3.456); expect(await agencyDataSpend('agB')).toEqual({ usd: 3.46, capUsd: 20 }) })

// agency-agents-admin.test.ts
describe('setAgencyAgentDataCap', () => {
  it('refuses a MEMBER', async () => { expect(await setAgencyAgentDataCap('a1', 5)).toEqual({ error: 'Forbidden' }) })
  it.each([-1, 1000.01, 1.234, NaN])('refuses %p', async (cap) => { expect(await setAgencyAgentDataCap('a1', cap)).toHaveProperty('error') })
  it('accepts 0, 12.5, 1000 and null', async () => { for (const cap of [0, 12.5, 1000, null]) expect(await setAgencyAgentDataCap('a1', cap)).toEqual({ ok: true }) })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/agency-agents/__tests__/data-spend.test.ts src/actions/__tests__/agency-agents-admin.test.ts`
Expected: FAIL

- [ ] **Step 3: Edit the schema, write the migration with the Write tool, and apply it to `platform_dev`**

Confirm the `.env` check first (Global Constraints). Run: `npx prisma migrate dev` (shadow `platform_shadow`). It should apply `20261224000000_agent_data_spend` with no drift prompt. If Prisma wants to create a different migration, stop and compare it with the SQL above. Then run `npx prisma generate`.

- [ ] **Step 4: Implement `data-spend.ts` and `setAgencyAgentDataCap`, and add the database.md line**

- [ ] **Step 5: Run the tests to verify they pass**

Run: the same jest command, plus `npx tsc --noEmit`. Expected: PASS, no type errors

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261224000000_agent_data_spend/migration.sql src/lib/agency-agents/data-spend.ts src/actions/agency-agents-admin.ts .claude/rules/database.md src/lib/agency-agents/__tests__/data-spend.test.ts src/actions/__tests__/agency-agents-admin.test.ts
git commit -m "feat(agents): per-agency monthly keyword data cap"
```

---

### Task 7: `keyword_data` and `serp_check`

**Files:**
- Modify: `src/lib/dataforseo/client.ts`
- Create: `src/lib/dataforseo/keywords.ts`, `src/lib/dataforseo/serp-check.ts`
- Create: `src/lib/agency-agents/mcp/keyword-tools.ts`
- Modify: `server.ts`, `chat-events.ts`
- Test: `src/lib/dataforseo/__tests__/keywords.test.ts`, `src/lib/dataforseo/__tests__/serp-check.test.ts`, `src/lib/agency-agents/__tests__/mcp-keyword-tools.test.ts`, `agent-mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 6 (`reserveDataSpend`, `settleDataSpend`, `DATA_CAP_REACHED`), Task 1 (`fileResult`, `toCsv`, `fitRows`), `isDataForSeoConfigured`, `tenantDb` (client `website`, `businessName`), `GRID_ZOOM` (map-grids constants).
- Produces (client.ts): `dfsPost<T>(path: string, body: unknown, opts?: { signal?: AbortSignal }): Promise<T>` (signal passed to fetch, existing callers unchanged), and `dfsCost(json: unknown): number | null` (the top-level `cost` when it is a finite number of 0 or more).
- Produces (keywords.ts):
  - `type KeywordRow = { keyword: string; searchVolume: number | null; cpc: number | null; competition: number | null; competitionLevel: string | null; monthly: { month: string; volume: number | null }[] }`
  - `searchVolume(a: { keywords: string[]; locationName: string; languageCode: string; signal?: AbortSignal }): Promise<{ rows: KeywordRow[]; costUsd: number | null }>`: `POST /v3/keywords_data/google_ads/search_volume/live`. Rows come from `tasks[0].result[]`. A task status of 40000 or more throws (same rule as `taskItems` in maps.ts).
  - `relatedKeywords(a: { seed: string; locationName: string; languageCode: string; limit: number; signal?: AbortSignal }): Promise<{ rows: KeywordRow[]; costUsd: number | null }>`: `POST /v3/dataforseo_labs/google/related_keywords/live` (`depth: 1`). Rows come from `tasks[0].result[0].items[].keyword_data`.
  - Estimates (exported, checked against DataForSEO's current price list while implementing; the tests import the constants): `KEYWORD_VOLUME_EST_USD = 0.075`, `RELATED_KEYWORDS_EST_USD = 0.02`
- Produces (serp-check.ts):
  - `type SerpItem = { position: number; type: string; title: string; domain: string | null; url: string | null; rating: number | null; reviewsCount: number | null }`
  - `organicSerp(a: { keyword; locationName; languageCode; device: 'desktop' | 'mobile'; depth: number; signal? }): Promise<{ items: SerpItem[]; costUsd: number | null }>`: `/v3/serp/google/organic/live/advanced`, organic, local pack and featured snippet items, with `rank_group` as the position
  - `mapsSerp(a: { keyword; locationName?: string; coordinate?: { lat: number; lng: number }; languageCode; device; depth; signal? }): Promise<{ items: SerpItem[]; costUsd: number | null }>`: `/v3/serp/google/maps/live/advanced`. A coordinate becomes `location_coordinate: "lat,lng,<GRID_ZOOM>z"`.
  - `SERP_EST_USD_PER_10 = 0.002`, `serpEstimate(depth: number): number` = `SERP_EST_USD_PER_10 * Math.ceil(depth / 10)`
  - `matchClient(items: SerpItem[], client: { website: string | null; businessName: string }): SerpItem | null`: the first item whose domain equals the client's website domain or is a subdomain of it (lowercase, `www.` stripped), else the first maps item whose normalised title equals the business name (lowercase, punctuation and spaces collapsed)
- Produces (keyword-tools.ts): `registerAgentKeywordTools(server, ctx)`, `KEYWORD_DATA_OFF = "Keyword data isn't available right now."`, `KEYWORD_DATA_FAILED = "Keyword data couldn't be fetched right now. Try again later."`, `resetKeywordCacheForTests()`

Tool `keyword_data`. Description: "Keyword search volume, CPC, competition and 12-month trend for up to 50 keywords (mode volume), or up to 100 related keyword ideas for one seed (mode ideas), for a location. Paid data with a monthly limit per agency, so ask for what you need once." Input `{ clientAccountId, mode: z.enum(['volume', 'ideas']), keywords?: z.array(z.string().trim().min(1).max(80)).min(1).max(50) (required for volume), seed?: z.string().trim().min(1).max(80) (required for ideas), locationName?: z.string().max(120) (default 'United States'), languageCode?: z.string().regex(/^[a-z]{2}$/) (default 'en'), limit?: 1–100 (default 50, ideas only), exportCsv?: boolean }`. Output `{ mode, locationName, languageCode, keywords: KeywordRow[], cached: boolean }`. With `exportCsv`, or when `fitRows` cuts rows, the result is a `keyword-data-<mode>.csv` file with a summary first.

Tool `serp_check`. Description: "Live Google results for one keyword: organic (with local pack) or Maps, at a location or a point. Shows where this client ranks and the top results. Paid data with a monthly limit per agency." Input `{ clientAccountId, keyword: 1–80, type?: 'organic' | 'maps' (default organic), locationName?: max 120 (default 'United States'), lat?: −90..90, lng?: −180..180 (maps only, both or neither), device?: 'desktop' | 'mobile' (default desktop for organic, mobile for maps), depth?: 10–100 (default 20), languageCode? }`. Output `{ keyword, type, location, device, checkedAt, client: { position, title, url } | null, results: SerpItem[] (at most depth), cached }`. Neither tool returns a dollar figure.

Flow for both, in order: argument checks (missing `keywords`/`seed`, lat without lng, coordinate with organic give tool errors), then `assertClientInScope`, then `isDataForSeoConfigured()` (else `KEYWORD_DATA_OFF`), then the cache, then `reserveDataSpend(agencyId, estimate)` (refused gives `DATA_CAP_REACHED`), then the call with `AbortSignal.timeout(60_000)`, then settle:
- On a response: settle `costUsd ?? estimate`.
- On a thrown error: settle 0 (refund), except a timeout or abort (`err.name === 'TimeoutError' || 'AbortError'`), which keeps the estimate. Return `KEYWORD_DATA_FAILED`. The provider message goes only to the server log.

Cache: an in-process `Map` on `globalThis` (`agentKeywordCache`), keyed `<agencyId>|<tool>|<JSON of the normalised arguments without clientAccountId; keywords lowercased, trimmed and sorted>` (`serp_check` includes the client id, since the match is per client). TTL 24 h for `keyword_data` and 1 h for `serp_check`. At most 500 entries, dropping the oldest first. A cache hit doesn't reserve and sets `cached: true`. The key always includes the agency, so a cache hit never crosses agencies.

- [ ] **Step 1: Write the failing tests**

```ts
// keywords.test.ts / serp-check.test.ts (mock fetch)
it('searchVolume posts keywords, location and language and returns rows and cost', async () => {
  fetchJson({ cost: 0.075, tasks: [{ status_code: 20000, result: [{ keyword: 'roof repair', search_volume: 1900, cpc: 12.4, competition: 0.31, competition_level: 'LOW', monthly_searches: [{ year: 2026, month: 11, search_volume: 1600 }] }] }] })
  expect(await searchVolume({ keywords: ['roof repair'], locationName: 'Austin,Texas,United States', languageCode: 'en' })).toEqual({ costUsd: 0.075, rows: [{ keyword: 'roof repair', searchVolume: 1900, cpc: 12.4, competition: 0.31, competitionLevel: 'LOW', monthly: [{ month: '2026-11', volume: 1600 }] }] })
  expect(sentBody()).toEqual([{ keywords: ['roof repair'], location_name: 'Austin,Texas,United States', language_code: 'en' }])
})
it('a task-level error throws', async () => { fetchJson({ cost: 0, tasks: [{ status_code: 40501, status_message: 'Invalid Field' }] }); await expect(searchVolume(A)).rejects.toThrow() })
it('mapsSerp sends a coordinate at the grid zoom', async () => { await mapsSerp({ keyword: 'roofer', coordinate: { lat: 30.2, lng: -97.7 }, languageCode: 'en', device: 'mobile', depth: 20 }); expect(sentBody()[0].location_coordinate).toBe(`30.2,-97.7,${GRID_ZOOM}z`) })
it('matchClient finds the client by domain, subdomain or www, else by maps title', () => {
  expect(matchClient([item('other.test', 1), item('www.acme-roofing.test', 4)], { website: 'https://acme-roofing.test/', businessName: 'Acme' })?.position).toBe(4)
  expect(matchClient([mapsItem('ACME Roofing, LLC', 2)], { website: null, businessName: 'Acme Roofing LLC' })?.position).toBe(2)
  expect(matchClient([item('other.test', 1)], { website: 'acme.test', businessName: 'Acme' })).toBeNull()
})
it('serpEstimate charges per 10 results', () => { expect(serpEstimate(20)).toBeCloseTo(0.004); expect(serpEstimate(15)).toBeCloseTo(0.004) })

// mcp-keyword-tools.test.ts (mock data-spend, keywords, serp-check, isDataForSeoConfigured, tenantDb with two agencies)
it('agency B token is refused agency A client by id, with no reservation and no paid call', async () => {
  expect(text(await setup('agB', null).keyword_data({ clientAccountId: 'cM1', mode: 'volume', keywords: ['a'] }))).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  expect(reserveDataSpend).not.toHaveBeenCalled(); expect(searchVolume).not.toHaveBeenCalled()
})
it('not configured: off text, nothing reserved', async () => { configured.mockReturnValue(false); expect(text(r)).toBe(`Error: ${KEYWORD_DATA_OFF}`); expect(reserveDataSpend).not.toHaveBeenCalled() })
it('cap reached: refused before the paid call', async () => { reserveDataSpend.mockResolvedValue({ ok: false, error: DATA_CAP_REACHED }); expect(text(r)).toBe(`Error: ${DATA_CAP_REACHED}`); expect(searchVolume).not.toHaveBeenCalled() })
it('reserves the estimate, then settles the real cost', async () => {
  searchVolume.mockResolvedValue({ rows: ROWS, costUsd: 0.05 })
  await call()
  expect(reserveDataSpend).toHaveBeenCalledWith('agB', KEYWORD_VOLUME_EST_USD)
  expect(settleDataSpend).toHaveBeenCalledWith('agB', KEYWORD_VOLUME_EST_USD, 0.05)
})
it('no cost in the response settles the estimate', async () => { searchVolume.mockResolvedValue({ rows: ROWS, costUsd: null }); await call(); expect(settleDataSpend).toHaveBeenCalledWith('agB', KEYWORD_VOLUME_EST_USD, KEYWORD_VOLUME_EST_USD) })
it('a provider error refunds and returns the neutral text', async () => {
  searchVolume.mockRejectedValue(new Error('DataForSEO /v3/... → 40100: auth'))
  const t = text(await call())
  expect(t).toBe(`Error: ${KEYWORD_DATA_FAILED}`)
  expect(settleDataSpend).toHaveBeenCalledWith('agB', KEYWORD_VOLUME_EST_USD, 0)
})
it('a timeout keeps the estimate', async () => { searchVolume.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' })); await call(); expect(settleDataSpend).toHaveBeenCalledWith('agB', KEYWORD_VOLUME_EST_USD, KEYWORD_VOLUME_EST_USD) })
it('the same call again within 24 h is cached: no reservation, no paid call', async () => {
  await call(); await call({ keywords: ['A '] }) // same after normalising
  expect(searchVolume).toHaveBeenCalledTimes(1); expect(reserveDataSpend).toHaveBeenCalledTimes(1); expect(body(last).cached).toBe(true)
})
it('the cache never crosses agencies', async () => { await setup('agB', null).keyword_data(ARGS_B); await setup('agency_magnet', null).keyword_data(ARGS_M_SAME); expect(searchVolume).toHaveBeenCalledTimes(2) })
it('volume needs keywords, ideas needs a seed', async () => { /* readable errors, no reservation */ })
it('serp_check: lat without lng, and a coordinate on organic, are refused before anything', async () => { /* … */ })
it('serp_check: returns the client match and never a cost', async () => {
  organicSerp.mockResolvedValue({ items: [item('acme-roofing.test', 3)], costUsd: 0.004 })
  const b = body(await setup('agB', null).serp_check({ clientAccountId: 'cB1', keyword: 'roofer austin' }))
  expect(b.client).toMatchObject({ position: 3 }); expect(JSON.stringify(b)).not.toMatch(/cost/i)
})
it('no vendor or house names in descriptions or errors', () => {
  const texts = [...descriptions(), KEYWORD_DATA_OFF, KEYWORD_DATA_FAILED, DATA_CAP_REACHED]
  for (const t of texts) expect(t).not.toMatch(/dataforseo|seo utils|magnet|sonic/i)
})
```

Add `keyword_data` and `serp_check` to the server test's tool list. The list now has sixteen tools.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/dataforseo src/lib/agency-agents/__tests__/mcp-keyword-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement the client.ts change, `keywords.ts`, `serp-check.ts`, `keyword-tools.ts`, the registration in `server.ts`, and `TOOL_STATUS` (`keyword_data: 'Looking up keyword data…'`, `serp_check: 'Checking live search results…'`)**

Check the two estimate constants and `SERP_EST_USD_PER_10` against DataForSEO's current price list. Keep each at or above the real price, so a reservation never under-holds.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/serp src/lib/map-grids` (the `dfsPost` change must not affect them). Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dataforseo/client.ts src/lib/dataforseo/keywords.ts src/lib/dataforseo/serp-check.ts src/lib/dataforseo/__tests__/keywords.test.ts src/lib/dataforseo/__tests__/serp-check.test.ts src/lib/agency-agents/mcp/keyword-tools.ts src/lib/agency-agents/mcp/server.ts src/lib/agency-agents/chat-events.ts src/lib/agency-agents/__tests__/mcp-keyword-tools.test.ts src/lib/agency-agents/__tests__/agent-mcp-server.test.ts
git commit -m "feat(agents): keyword_data and serp_check with the per-agency cap"
```

---

### Task 8: Team view and edit of the keyword data cap

**Files:**
- Modify: `src/actions/agency-agent-chat.ts` (`getAgentUsage`)
- Modify: `src/components/agency-agents/AgentUsageCard.tsx`
- Modify: `src/app/(portal)/portal/agents/page.tsx`
- Test: `src/lib/agency-agents/__tests__/chat-actions.test.ts`

**Interfaces:**
- Consumes: Task 6 (`agencyDataSpend`, `setAgencyAgentDataCap`).
- Produces: `getAgentUsage()` returns `{ runs, cap, report, dataSpend?: { usd: number; capUsd: number | null } }`. `dataSpend` is present only when `me.viewer === 'team'`. For an agency user the key is absent, removed on the server like `withoutCost`. `AgentUsageCard` gets new props `dataSpend?: { usd: number; capUsd: number | null }` and `canEditDataCap: boolean` (`me.viewer === 'team' && me.canWrite`).

UI (inside the existing card, under the runs line, only when `dataSpend` is given): "Keyword data this month: **$3.40** of $20.00", or "of No cap" for the house agency. When `canEditDataCap && capUsd !== null`, show a second inline form like the run-cap form: label "Monthly keyword data cap ($)", number input (`min 0`, `max 1000`, `step 0.01`, `id="agent-data-cap"`), **Save**, **Use default**. Toasts: "Keyword data cap saved." / "The keyword data cap is back to the default." Client-side check: same rule and message as the action. Use semantic tokens only, as in the existing card.

- [ ] **Step 1: Write the failing tests**

```ts
it('getAgentUsage gives the team viewer the keyword data spend and cap', async () => {
  asTeamViewer('ADMIN', 'agB'); agencyDataSpend.mockResolvedValue({ usd: 3.4, capUsd: 20 })
  expect(await getAgentUsage()).toMatchObject({ dataSpend: { usd: 3.4, capUsd: 20 } })
})
it('getAgentUsage leaves dataSpend out for an agency user, without reading it', async () => {
  asAgencyUser('agB')
  const r = await getAgentUsage()
  expect(r).not.toHaveProperty('dataSpend'); expect(agencyDataSpend).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/agency-agents/__tests__/chat-actions.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement the action change, the card and the page props**

- [ ] **Step 4: Run the tests, then check the page in the browser**

Run: `npx jest src/lib/agency-agents/__tests__/chat-actions.test.ts`. Expected: PASS.
Then `npm run dev` (after the `.env` check). As a team ADMIN, pick a non-house agency, open `/portal/agents`, set the cap to 12.5, Save, reload (it shows "of $12.50"), then Use default (it shows "of $20.00"). Check in light and dark mode. Signed in as that agency's user, the keyword data line doesn't show. Picking the house agency shows "of No cap" with no form.

- [ ] **Step 5: Commit**

```bash
git add src/actions/agency-agent-chat.ts src/components/agency-agents/AgentUsageCard.tsx "src/app/(portal)/portal/agents/page.tsx" src/lib/agency-agents/__tests__/chat-actions.test.ts
git commit -m "feat(agents): team sees and edits the keyword data cap on the usage card"
```

---

### Task 9: Docs and whole-branch check

**Files:**
- Modify: `docs/MCP-REFERENCE.md` (Agent MCP section)
- Modify: `.claude/rules/agency-agents.md`

- [ ] **Step 1: Update `docs/MCP-REFERENCE.md`**

Replace the "Read only or propose only … spends a paid API" bullet with: "Reads (stored and live) or proposals. Nothing changes live client data or sends anything. `keyword_data` and `serp_check` are paid reads under a monthly dollar limit per agency. Credentials are never returned." Add seven rows to the table: `gbp_read`, `gsc_query`, `ga4_report`, `drive_list`, `drive_read`, `keyword_data`, `serp_check` (one line each, as in the tool descriptions). Add one bullet on file outputs: CSV exports and Drive files come back as C1 `resource` blocks after a one-line summary, and the sidecar saves them to `./in/`.

- [ ] **Step 2: Update `.claude/rules/agency-agents.md`**

- Frontmatter: no change (the paths already cover `src/lib/agency-agents/**`). Add `src/lib/dataforseo/keywords.ts`, `src/lib/dataforseo/serp-check.ts` and `src/lib/platform/client-drive-read.ts` to `paths:`.
- "The nine tools" becomes "The tools". Add a "Live reads (workbench W2)" subsection: one bullet per tool with its limits; the login order (GBP/GSC/GA4 through `resolveClientLogin`, with GSC/GA4 through `resolveFetchLogin` + `FetchSession`; Drive through `agencyDrive`; BROKEN fails; `tool:gbp` / `tool:analytics` gates); the Drive ancestry rule and the `drive.file` limit; C1 files and `MAX_INLINE_CHARS`; every tool goes to every agent key.
- Add a "Keyword data cap" paragraph: the three columns, the $20 default, house uncapped, reserve then settle, the refund and timeout rules, the cache (24 h / 1 h, per agency), team-only display and edit on `AgentUsageCard` (`setAgencyAgentDataCap`), and `DATA_CAP_REACHED`.
- In **Rules**, replace "Read or propose only … No DataForSEO, image generation, WordPress, Drive or email from a tool." with: "No tool changes live client data or sends anything. Live reads use the resolvers above and never call a write helper or `assertOutboundAllowed`. DataForSEO only through `keyword_data` / `serp_check` under the cap (any `OUTBOUND_MODE`, like map grids Run now). No image generation (W3), WordPress or email from a tool. Tool text never names the data vendor."
- Check the file stays under 40,000 characters (`wc -c .claude/rules/agency-agents.md`).

- [ ] **Step 3: Whole-branch verification**

Run: `npx tsc --noEmit`. Expected: no errors.
Run: `npm run lint`. Expected: no errors (in particular, no `@/lib/prisma` import in `src/lib/agency-agents/mcp/*-tools.ts`).
Run: `npx jest src/lib/agency-agents src/lib/gbp src/lib/analytics-store/fetch src/lib/platform src/lib/dataforseo src/lib/serp src/lib/map-grids src/actions/__tests__/agency-agents-admin.test.ts`. Expected: all pass.
Run: `npx jest src/lib/__tests__/no-server-logins.test.ts`. Expected: pass (no env login read added).

- [ ] **Step 4: Commit**

```bash
git add docs/MCP-REFERENCE.md .claude/rules/agency-agents.md
git commit -m "docs(agents): live read tools and keyword data cap"
```

---

### Task 10: Editable profile fields in `gbp_read` (for W3's `gbp_profile_update`)

Added 2026-12-10, after Tasks 1–4 were built on `feat/agent-read-tools` (spec §6.7). Task 2's profile already returns the description, category names and hours. W3's `gbp_profile_update` also needs the category ids, the services, the structured service types the categories allow, split and overnight hours, and the edit flags. Do this task on the same branch before it merges, then run Task 9 Step 3 again.

**Files:**
- Modify: `src/lib/gbp/api.ts`, `src/lib/gbp/types.ts`, `src/lib/gbp/parse.ts`, `src/lib/agency-agents/mcp/google-tools.ts`, `docs/MCP-REFERENCE.md`
- Test: `src/lib/gbp/__tests__/api-read.test.ts` (extend), `src/lib/agency-agents/__tests__/mcp-google-tools.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2's `getLocationProfile`, `parseLocationProfile` and `GbpLocationProfile`.
- Produces (types.ts):
  - `GbpPrice = { currencyCode: string; units: string; nanos: number }`
  - `GbpService = { kind: "structured"; serviceTypeId: string; name: string | null; description: string | null; price: GbpPrice | null } | { kind: "freeform"; categoryId: string; name: string; description: string | null; price: GbpPrice | null }`
  - `GbpServiceType = { categoryId: string; serviceTypeId: string; name: string }`
  - `GbpCategoryInfo = { id: string; name: string; serviceTypes: { serviceTypeId: string; name: string }[] }`
  - `GbpLocationProfile` gains:
    - `primaryCategoryId: string | null` and `additionalCategoryIds: string[]` (Google's full `categories/gcid:…` names, same order as the display names)
    - `regionCode: string | null` (from `storefrontAddress.regionCode`) and `languageCode: string | null`
    - `services: GbpService[]`
    - `canModifyServiceList: boolean | null` and `hasPendingEdits: boolean` (from `metadata`)
  - `regularHours` entries gain `closeDay?: string`, set only when it differs from `day` (overnight). Several entries for one day are kept (split shifts). `specialHours` entries gain `endDate?: string`, set only when present.
- Produces (api.ts):
  - `PROFILE_MASK` gains `serviceItems` and `languageCode`.
  - `getCategories(clientAccountId: string, categoryIds: string[], regionCode: string, languageCode: string): Promise<GbpCategoryInfo[]>`: `GET ${INFO}/categories:batchGet?names=<each id>&view=FULL&regionCode=…&languageCode=…` through `authed` with `{ clientAccountId }`. Returns each category's id, display name and `serviceTypes`, in the order asked (Google's answer is unordered). An unknown id is simply missing from the result. At most 10 ids (primary + 9). A read: no outbound guard. W3 also uses it to check proposed category ids.
  - `parseLocationProfile` maps `serviceItems[]`: `structuredServiceItem` → `structured` (name null until joined), `freeFormServiceItem` → `freeform` with `label.displayName` / `label.description`. Items with neither are skipped.
- Produces (`gbp_read`): the `profile` section gains `categoryIds`, `services` and `serviceTypes`:
  - When the profile has categories, call `getCategories` with the profile's region (default `US`) and language (default `en`). Flatten its service types into `serviceTypes: GbpServiceType[]` and fill each structured service's `name` from them.
  - `serviceTypes` is cut to 200 entries.
  - A failure there leaves names null and `serviceTypes: []`; the profile section stays.
  - The tool description adds: "services and the service types its categories allow".

- [ ] **Step 1: Write the failing tests**

```ts
// api-read.test.ts
it('profile read asks for serviceItems and languageCode', async () => {
  await getLocationProfile('cB1', '123')
  expect(fetchUrls[0]).toMatch(/readMask=.*serviceItems.*languageCode|readMask=.*languageCode.*serviceItems/)
})
it('parseLocationProfile keeps category ids, services, split and overnight hours', () => {
  const p = parseLocationProfile(RAW_PROFILE_FULL)
  expect(p.primaryCategoryId).toBe('categories/gcid:roofing_contractor')
  expect(p.additionalCategoryIds).toEqual(['categories/gcid:gutter_cleaning_service'])
  expect(p.services).toEqual([
    { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', name: null, description: 'Leaks fixed fast', price: null },
    { kind: 'freeform', categoryId: 'categories/gcid:roofing_contractor', name: 'Skylight install', description: null, price: null },
  ])
  expect(p.regularHours.filter((h) => h.day === 'MONDAY')).toHaveLength(2)                   // split shift
  expect(p.regularHours.find((h) => h.day === 'FRIDAY')).toMatchObject({ closeDay: 'SATURDAY' }) // overnight
  expect(p.canModifyServiceList).toBe(true)
})
it('getCategories reads FULL view with the client login and no outbound guard', async () => {
  fetchJson({ categories: [{ name: 'categories/gcid:roofing_contractor', displayName: 'Roofing contractor', serviceTypes: [{ serviceTypeId: 'job_type_id:roof_repair', displayName: 'Roof repair' }] }] })
  expect(await getCategories('cB1', ['categories/gcid:roofing_contractor'], 'US', 'en'))
    .toEqual([{ id: 'categories/gcid:roofing_contractor', name: 'Roofing contractor', serviceTypes: [{ serviceTypeId: 'job_type_id:roof_repair', name: 'Roof repair' }] }])
  expect(fetchUrls[0]).toMatch(/categories:batchGet\?.*view=FULL/)
  expect(resolveClientLogin).toHaveBeenCalledWith('cB1', 'GOOGLE_GBP')
  expect(assertOutboundAllowed).not.toHaveBeenCalled()
})

// mcp-google-tools.test.ts
it('gbp_read: profile carries category ids, named services and service types', async () => {
  const b = body(await call())
  expect(b.profile.services[0]).toMatchObject({ kind: 'structured', name: 'Roof repair' })
  expect(b.profile.serviceTypes).toContainEqual(expect.objectContaining({ serviceTypeId: 'job_type_id:roof_repair' }))
})
it('gbp_read: a failed service type read keeps the profile', async () => {
  getCategories.mockRejectedValue(new Error('GBP GET 500: x'))
  const b = body(await call())
  expect(b.profile.title).toBe('Acme Roofing'); expect(b.profile.serviceTypes).toEqual([]); expect(b.profile.services[0].name).toBeNull()
})
it('gbp_read: agency B token still refused agency A client, no service type read', async () => {
  await setup('agB', null).gbp_read({ clientAccountId: 'cM1' })
  expect(getCategories).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/lib/gbp/__tests__/api-read.test.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement** the types, the parser, `getCategories`, the `gbp_read` join and the description line. In `docs/MCP-REFERENCE.md`, update the `gbp_read` row.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, plus `npx jest src/lib/gbp` and `npx tsc --noEmit`. Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/gbp/api.ts src/lib/gbp/types.ts src/lib/gbp/parse.ts src/lib/gbp/__tests__/api-read.test.ts src/lib/agency-agents/mcp/google-tools.ts src/lib/agency-agents/__tests__/mcp-google-tools.test.ts docs/MCP-REFERENCE.md
git commit -m "feat(agents): gbp_read returns category ids, services and service types"
```

---

## White label

1. **Whose accounts:** Business Profile, Search Console and GA4 use `resolveClientLogin` (client login, agency, grey). Drive uses `agencyDrive` (agency Drive, grey). A BROKEN login fails. DataForSEO is the platform's own paid account, not a client login, and is limited per agency by the cap. No env logins.
2. **Sender:** no email path.
3. **Reaches the client:** nothing is sent. Reads don't touch `OUTBOUND_MODE`, and DataForSEO follows the map grids paid-read rule.
4. **Tenant isolation:** `agencyId` comes from the run token. Client rows, data source ids and the Drive root are read through `tenantDb`. Drive files are checked against the client's own root, because one agency or grey login sees every client. Each tool has a cross-agency test (agency B's token is refused agency A's client by id), and the cache is keyed by agency.
5. **Feature keys:** `tool:agents` + `agent:<key>` (route), plus the resolvers' `tool:gbp` / `tool:analytics`. No new key. New agencies get them through the launch switch and the defaults.
6. **Data:** no magnet DB. Live reads go to the source APIs, and stored analytics stay on `analytics_api`.
7. **Agents:** run-token scoped to one agency, as before.
8. **Tests:** two agencies (house + `agB`) in every tool test, refusals and no-call assertions, and no outbound guard calls on reads.

## Out of scope

Ads reads (Google Ads, Meta, LSA), `generate_image` and its cap, `propose_action` and the Business Profile write helpers (W3; Task 10 only adds the reads `gbp_profile_update` needs), a near-cap alert for keyword data in `ai-usage-alerts`, and reading files the agency made itself through Google's file picker (spec §8a, a later step).
