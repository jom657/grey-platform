# White-label Agencies (Steps 1 and 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every client an agency, let the team switch between agencies, keep white-label clients from receiving anything from us, and forward each agency's CallRail calls to its clients' WhatsApp groups from the agency's own number.

**Architecture:** One `Agency` row owns many `ClientAccount`s; everything else (projects, automations, tools) finds its agency through the client. `AgencyConnection` holds each agency's encrypted credentials. House clients keep today's env vars untouched; white-label clients only ever use their own connection and fail with a clear message otherwise.

**Tech Stack:** Next.js 16 server actions, Prisma 7 + Postgres, shadcn/ui, Jest, node-cron, Whapi, CallRail API v3.

**Spec:** `docs/superpowers/specs/2026-11-07-white-label-agencies-design.md`

## Global Constraints

- Existing Magnet Marketing clients see no change in what they receive or how automations run.
- A white-label client never falls back to our Google login, WhatsApp number or email address.
- The database is shared by dev and prod. Migrations are additive and safe with older code running. Write `migration.sql` with the Write tool, never PowerShell. Applying a migration needs the user's go-ahead at that moment.
- Credentials are encrypted with `encryptKey` / `decryptKey` from `src/lib/agents/security/crypto.ts` and never returned to the browser or logged. Caller names and phone numbers are not logged either.
- `requireAdminOrManager()` allows MEMBER. Agency settings need a real ADMIN/MANAGER check.
- UI follows `docs/ui-patterns.md`. Check light and dark modes. The user runs the dev server themselves; ask them to start it when verifying in a browser.
- Never commit or push unless the user approved it for this run. Work on a new branch `feat/white-label-agencies` from `origin/main`, not `feat/meta-social`. Commit messages use lowercase prefixes and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Cheap checks after each task: `npx tsc --noEmit` and `npx jest <touched paths>`.

## Review Focus

- Turning on lead forwarding for a client with months of CallRail history: no old calls are sent (Task 9).
- The webhook and the 5-minute tick seeing the same call at the same moment: exactly one WhatsApp message (Task 9).
- A CallRail call whose `start_time` carries the client's timezone offset: the message shows the client's local time, not UTC or Manila (Task 8).
- A white-label client whose agency WhatsApp connection is missing or disconnected: nothing goes out through our number, and the team is told (Tasks 6, 9).
- A Whapi status webhook from an agency's number: our own `WhatsappConnection` row stays unchanged (Task 7).

---

## File Structure

- `src/lib/agencies/constants.ts`: client-safe ids, service names, types.
- `src/lib/agencies/agency.ts`: look up a client's or project's agency.
- `src/lib/agencies/connections.ts`: save and read encrypted credentials, webhook tokens.
- `src/lib/agencies/scope.ts`: the switcher's current scope and Prisma filters.
- `src/lib/agencies/recipients.ts`: which email addresses belong to white-label clients.
- `src/actions/agencies.ts`: agency admin and switcher actions.
- `src/app/(dashboard)/admin/agencies/`, `src/components/admin/agencies/`: Agencies pages.
- `src/components/shared/AgencySwitcher.tsx`: the switcher.
- `src/lib/whatsapp/group-policy.ts`: what may be sent to a group.
- `src/lib/callrail/client.ts`, `parse.ts`, `leads.ts`, `message.ts`, `tick.ts`: CallRail API and the lead pipeline.
- `src/app/api/integrations/callrail/webhooks/[connectionId]/route.ts`, `src/app/api/whatsapp/webhook/agency/[connectionId]/route.ts`: inbound webhooks.

---

### Task 1: Agency data model and resolver

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261107000000_white_label_agencies/migration.sql`
- Create: `src/lib/agencies/constants.ts`, `src/lib/agencies/agency.ts`, `src/lib/agencies/connections.ts`
- Test: `src/lib/agencies/__tests__/agency.test.ts`, `src/lib/agencies/__tests__/connections.test.ts`

**Interfaces:**
- Produces, in `constants.ts`: `HOUSE_AGENCY_ID = "agency_magnet"`, `type AgencyService = "GOOGLE_GBP" | "GOOGLE_ADS" | "WHATSAPP" | "CALLRAIL"`, `type AgencySummary = { id: string; kind: "HOUSE" | "WHITE_LABEL"; name: string; brandName: string }`.
- Produces, in `agency.ts`: `getAgencyForClient(clientAccountId: string): Promise<AgencySummary>`, `getAgencyForProject(projectId: string): Promise<AgencySummary>` (a project without a client resolves to the house agency).
- Produces, in `connections.ts`: `class AgencyConnectionError extends Error { service; agencyName }`, `saveConnection(agencyId, service, secrets: Record<string, string>, label: string | null): Promise<void>`, `getConnectionSecrets(agencyId, service): Promise<Record<string, string>>` (throws `AgencyConnectionError` when missing or `status = "BROKEN"`), `markConnectionBroken(agencyId, service, error: string)`, `listConnections(agencyId)` (no secrets), `webhookTokenFor(connectionId: string): string`, `verifyWebhookToken(connectionId, token): boolean`.

- [ ] **Step 1: Add the schema**

```prisma
enum AgencyKind { HOUSE WHITE_LABEL }

model Agency {
  id          String     @id @default(cuid())
  name        String     @unique
  kind        AgencyKind @default(WHITE_LABEL)
  brandName   String
  logoUrl     String?
  reportEmail String?
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
  clients     ClientAccount[]
  connections AgencyConnection[]
}

model AgencyConnection {
  id         String   @id @default(cuid())
  agencyId   String
  agency     Agency   @relation(fields: [agencyId], references: [id], onDelete: Cascade)
  service    String
  secretsEnc String   @db.Text
  label      String?
  status     String   @default("CONNECTED") // CONNECTED | BROKEN
  lastError  String?
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  @@unique([agencyId, service])
}

model CallrailLead {
  id              String        @id @default(cuid())
  callId          String        @unique
  clientAccountId String
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  status          String        @default("PENDING") // PENDING | SENDING | SENT | SKIPPED | FAILED
  callStartedAt   DateTime
  error           String?
  whatsappMessageId String?
  sentAt          DateTime?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt
  @@index([status, callStartedAt])
}
```

On `ClientAccount` add: `agencyId String @default("agency_magnet")`, the `agency` relation (`onDelete: Restrict`), `callrailAccountId String?`, `callrailCompanyId String? @unique`, `callrailLeadsEnabledAt DateTime?` (null = off), `callrailLeads CallrailLead[]`, and `@@index([agencyId])`.

- [ ] **Step 2: Write `migration.sql` with the Write tool**

Create the tables, insert `('agency_magnet', 'Magnet Marketing', 'HOUSE', 'Magnet Marketing', now())` before adding the column, then add `"agencyId" TEXT NOT NULL DEFAULT 'agency_magnet'` with its foreign key. Generate with `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script` as a reference and add the insert by hand. Run `npx prisma generate`. Ask the user before running `npx prisma migrate deploy`.

- [ ] **Step 3: Write the failing tests**

```ts
it("resolves a project with no client to the house agency", async () => {
  db.project.findUnique.mockResolvedValue({ clientAccount: null });
  db.agency.findUniqueOrThrow.mockResolvedValue(HOUSE);
  expect((await getAgencyForProject("p1")).id).toBe(HOUSE_AGENCY_ID);
});
it("throws AgencyConnectionError when the connection is missing", async () => {
  db.agencyConnection.findUnique.mockResolvedValue(null);
  await expect(getConnectionSecrets("a1", "WHATSAPP")).rejects.toBeInstanceOf(AgencyConnectionError);
});
it("throws AgencyConnectionError when the connection is broken", async () => { /* status "BROKEN" */ });
it("round-trips secrets through encryption and never stores plaintext", async () => {
  await saveConnection("a1", "CALLRAIL", { apiKey: "secret-value" }, null);
  const data = db.agencyConnection.upsert.mock.calls[0][0].create;
  expect(data.secretsEnc).not.toContain("secret-value");
});
it("verifyWebhookToken rejects a token from another connection", () => {
  expect(verifyWebhookToken("c1", webhookTokenFor("c2"))).toBe(false);
  expect(verifyWebhookToken("c1", webhookTokenFor("c1"))).toBe(true);
});
```

- [ ] **Step 4: Run them and confirm they fail**

Run: `npx jest src/lib/agencies`
Expected: FAIL, modules not found.

- [ ] **Step 5: Implement `agency.ts` and `connections.ts`**

`webhookTokenFor` is `HMAC-SHA256(AUTH_SECRET, "agency-webhook:" + connectionId)` as hex; `verifyWebhookToken` uses `timingSafeEqual`. Saving resets `status` to `CONNECTED` and clears `lastError`.

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `npx jest src/lib/agencies`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add prisma src/lib/agencies
git commit -m "feat(agencies): add agency model, connections and resolver"
```

### Task 2: Client-facing silence

**Files:**
- Create: `src/lib/agencies/recipients.ts`
- Modify: `src/lib/email.ts`, `src/lib/onboarding/assign-client.ts`, `src/actions/projects.ts:290-315`, `src/lib/email-replies/send.ts` and the draft request path in `src/lib/email-replies/`, `src/lib/clients/sync-magnet.ts`, `src/lib/lsa/scheduler.ts`, `src/lib/gbp/scheduler.ts`, `src/lib/gbp/post-scheduler.ts`, `src/lib/blog/channels/gbp.ts`
- Test: `src/lib/agencies/__tests__/recipients.test.ts`, `src/lib/__tests__/email-guard.test.ts`, plus cases in existing tests for the files above

**Interfaces:**
- Consumes: `getAgencyForClient`, `getAgencyForProject` (Task 1).
- Produces: `findWhiteLabelRecipients(emails: string[]): Promise<Set<string>>` (lowercased matches against `contactEmail` and `ccEmails` of clients whose agency is `WHITE_LABEL`).
- Produces: `sendEmail` result gains `blocked?: boolean`.

- [ ] **Step 1: Write the failing tests**

```ts
it("skips the send when every recipient belongs to a white-label client", async () => {
  mockRecipients(["client@x.com"]);
  const r = await sendEmail({ to: "CLIENT@x.com", subject: "s", react: el });
  expect(sendEmailViaGmail).not.toHaveBeenCalled();
  expect(r).toMatchObject({ success: false, blocked: true });
});
it("removes only the blocked address from a mixed send", async () => {
  mockRecipients(["client@x.com"]);
  await sendEmail({ to: ["team@y.com"], cc: ["client@x.com"], subject: "s", react: el });
  expect(sendEmailViaGmail.mock.calls[0][0].cc).toEqual([]);
});
it("sends nothing when the recipient lookup fails", async () => { /* lookup rejects: no Gmail call, success false */ });
it("assignClientToProject refuses a white-label project with 409 and creates no user", async () => { /* ... */ });
it("createProject creates a white-label client's project without a welcome email", async () => { /* ... */ });
it("clientAccountToMagnetPatch withholds platform ids for a white-label client", () => {
  const p = clientAccountToMagnetPatch(account, { withholdPlatformIds: true });
  for (const k of ["ga_id","fb_account_id","google_ads_id","lsa_customer_id","gbp_location_ids"]) expect(p).not.toHaveProperty(k);
});
it("LSA ticks only load clients of the house agency", async () => { /* where contains agencyId: HOUSE_AGENCY_ID */ });
it("the blog GBP connector fails with a message for a white-label client and calls no Google API", async () => { /* ... */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/__tests__/email-guard src/lib/agencies/__tests__/recipients src/lib/clients src/lib/onboarding`
Expected: FAIL.

- [ ] **Step 3: Implement the guard and the blocks**

Guard in `sendEmail`: normalize `to` + `cc`, call `findWhiteLabelRecipients`, drop matches, log a count (no addresses), return `{ success: false, blocked: true, error: "White label client: email not sent" }` when `to` ends up empty. A lookup failure returns failure without sending. `assignClientToProject` throws `ClientAssignValidationError("White label clients don't get portal access", 409)`; the REST and MCP routes already map it. `createProject` skips the portal block for those clients. `sendEmailReply` and draft requests refuse white-label tasks, because `sendGmailReply` doesn't pass through `sendEmail`. Sync passes `withholdPlatformIds` when the account's agency is `WHITE_LABEL`. LSA ticks, GBP sync and post schedulers add `agencyId: HOUSE_AGENCY_ID` to their client queries with a comment naming the Google logins step that removes it.

- [ ] **Step 4: Audit the rest**

Read each caller and add a table to this plan listing it and why it's now safe: `src/actions/auth.ts:125`, `client-auth.ts:62`, `agents/project-invocation.ts:163`, `email.ts:624,859,1005`, `invitations.ts:115,373,439`, `projects.ts:1017`, `task-emails.ts:157`, `api/ext/projects/[projectId]/client/route.ts:100`. Show a clear message in Send Client Update and the task email modal when `blocked` comes back. Also check the Blog share-with-client action returns a clear error for these clients.

Audit result (all go through the `sendEmail` guard unless noted):

| Caller | Sends to | Why it's safe for white-label clients |
|---|---|---|
| `actions/auth.ts:125`, `invitations.ts:115,439`, `projects.ts:1017` | Team members | Not client addresses; a matching address would be dropped |
| `actions/client-auth.ts:62` | CLIENT login code | These clients have no CLIENT users, and the guard drops the address |
| `actions/email.ts:624,859,1005` | Notifications and digests to users | No CLIENT users; the guard drops the address |
| `invitations.ts:373` inviteClient | Client welcome | Action refuses white-label projects before creating the user |
| `projects.ts:306`, `api/ext/.../client/route.ts:100` | Client welcome | `createProject` skips it; `assignClientToProject` throws 409 first |
| `agents/project-invocation.ts:163`, `task-emails.ts:157` | Client updates, task emails | Guard blocks; both throw the error and record a FAILED `ClientUpdate`, so the UI shows "White label client: email not sent" |
| `email-replies/send.ts` | Client replies | Skips `sendEmail`; has its own refusal, as does `requestDraft` |
| `actions/blog.ts:354` share with client | Portal users | Already refuses when a client has no portal users |

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx jest src/lib src/actions/__tests__`
Expected: PASS, with no change to existing tests except added mocks.

- [ ] **Step 6: Commit**

```bash
git add src
git commit -m "feat(agencies): keep white-label clients from receiving anything from us"
```

### Task 3: Agencies admin page

**Files:**
- Create: `src/actions/agencies.ts`, `src/app/(dashboard)/admin/agencies/page.tsx`, `src/app/(dashboard)/admin/agencies/[agencyId]/page.tsx`, `src/components/admin/agencies/AgenciesList.tsx`, `src/components/admin/agencies/AgencyDetail.tsx`
- Modify: `src/components/shared/sidebar.tsx` (admin nav item)
- Test: `src/actions/__tests__/agencies.test.ts`

**Interfaces:**
- Consumes: `saveConnection`, `listConnections`, `webhookTokenFor` (Task 1).
- Produces: `listAgencies(): Promise<(AgencySummary & { clientCount: number })[]>` (any team role), `getAgencyDetail(id)` (agency, connections without secrets, webhook URLs; ADMIN/MANAGER), `createAgency({ name, brandName, reportEmail? })`, `updateAgency(id, patch)`, `saveWhatsappConnection(agencyId, token)`, `saveCallrailConnection(agencyId, apiKey)`, `disconnectAgencyService(agencyId, service)`. Writes are ADMIN/MANAGER only.

- [ ] **Step 1: Write the failing tests**

```ts
it("rejects a MEMBER creating an agency", async () => { /* role MEMBER: throws, nothing created */ });
it("creates agencies as WHITE_LABEL and never lets kind be set from input", async () => { /* ... */ });
it("refuses to change the house agency's kind or delete it", async () => { /* ... */ });
it("never returns secrets from listConnections", async () => {
  expect(JSON.stringify(await getAgencyDetail("a1"))).not.toContain("secretsEnc");
});
it("rejects a CallRail key that fails the live check and saves nothing", async () => { /* GET /v3/a.json 401 */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/actions/__tests__/agencies`
Expected: FAIL.

- [ ] **Step 3: Implement the actions and pages**

Detail page: brand fields; one row per service from the mockup with status, label, Connect / Replace / Disconnect; webhook URLs to copy for WhatsApp (`/api/whatsapp/webhook/agency/<connectionId>?t=<token>`) and CallRail (`/api/integrations/callrail/webhooks/<connectionId>?t=<token>`). Google rows show "Coming later" until the Google logins step. The WhatsApp save checks the token against Whapi `/health`; the CallRail save uses `listAccounts` (Task 8 reuses it, so define it in `src/lib/callrail/client.ts` here). Tokens are write-only inputs, never pre-filled.

- [ ] **Step 4: Verify in the browser**

Ask the user to run `npm run dev`. Create an agency, connect a test value, check light and dark, and confirm no token appears in page source.

- [ ] **Step 5: Run the tests, then commit**

Run: `npx jest src/actions/__tests__/agencies`
Expected: PASS.

```bash
git add src
git commit -m "feat(agencies): add agencies admin page"
```

### Task 4: Agency on clients

**Files:**
- Modify: `src/lib/clients/schema.ts`, `src/actions/clients.ts`, `src/lib/onboarding/services.ts:152`, `src/lib/clients/upsert.ts:169`, `src/lib/clients/reconcile.ts:179,228`, `src/components/analytics/clients/ClientsTable.tsx`, `ClientEditSheet.tsx`, `ClientsAdminView.tsx`, `src/components/project/create-project-modal.tsx`, `src/actions/projects.ts`
- Test: `src/actions/__tests__/clients-agency.test.ts`

**Interfaces:**
- Consumes: `listAgencies` (Task 3).
- Produces: `agencyId` accepted by `clientAccountCreateSchema`; `ensureClientAccount` input gains `agencyId?: string`.

- [ ] **Step 1: Write the failing tests**

```ts
it("createClientAccount stores the chosen agency", async () => { /* ... */ });
it("createClientAccount requires an agency in the input", async () => { /* schema rejects a missing agencyId */ });
it("ensureClientAccount passes agencyId through on create", async () => { /* ... */ });
it("upsert and reconcile set HOUSE_AGENCY_ID explicitly", async () => { /* create data has agencyId */ });
it("createProject allows a white-label new client with no email", async () => { /* ... */ });
it("createProject still requires email for a house new client", async () => { /* ... */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/actions/__tests__/clients-agency`
Expected: FAIL.

- [ ] **Step 3: Implement**

Every `clientAccount.create` sets `agencyId` explicitly. Moving a client between agencies is allowed from the edit sheet for ADMIN/MANAGER, with a confirmation. Clients table gets an Agency column with a purple pill for white label. New-client forms default the agency from a prop (Task 5 passes the current scope).

- [ ] **Step 4: Run the tests, verify the Clients page in light and dark, then commit**

Run: `npx jest src/actions/__tests__/clients-agency`
Expected: PASS.

```bash
git add src
git commit -m "feat(agencies): add agency to clients and project creation"
```

### Task 5: Agency switcher

**Files:**
- Create: `src/lib/agencies/scope.ts`, `src/components/shared/AgencySwitcher.tsx`
- Modify: `src/actions/agencies.ts`, `src/app/(dashboard)/layout.tsx`, `src/components/shared/sidebar.tsx`, then the list queries below
- Test: `src/lib/agencies/__tests__/scope.test.ts`

**Interfaces:**
- Produces: `getAgencyScope(): Promise<string | null>` (null = all; reads the `agency-scope` cookie; an unknown id, or a CLIENT user, gives null), `clientScopeWhere(scope): Prisma.ClientAccountWhereInput`, `projectScopeWhere(scope): Prisma.ProjectWhereInput`, action `setAgencyScope(agencyId: string | null)`.

- [ ] **Step 1: Write the failing tests**

```ts
it("returns null for all agencies and an empty filter", () => {
  expect(clientScopeWhere(null)).toEqual({});
  expect(projectScopeWhere(null)).toEqual({});
});
it("filters projects by the client's agency", () => {
  expect(projectScopeWhere("a1")).toEqual({ clientAccount: { agencyId: "a1" } });
});
it("includes internal projects under the house agency", () => {
  expect(projectScopeWhere(HOUSE_AGENCY_ID)).toEqual({
    OR: [{ clientAccount: { agencyId: HOUSE_AGENCY_ID } }, { clientAccountId: null }],
  });
});
it("ignores a cookie naming a deleted agency", async () => { /* resolves to null */ });
it("ignores the cookie for CLIENT users", async () => { /* resolves to null */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/agencies/__tests__/scope`
Expected: FAIL.

- [ ] **Step 3: Implement the helper and the switcher**

The switcher sits under the brand in the sidebar for team roles, always shows the current agency, and has a collapsed-rail form (icon, tooltip, same menu) plus the mobile drawer. It's hidden while only the house agency exists. Selecting calls `setAgencyScope` then `router.refresh()`.

- [ ] **Step 4: Apply the scope to team list pages**

Use `clientScopeWhere` or `projectScopeWhere` in: `app/(dashboard)/projects/page.tsx:27`, `dashboard/page.tsx:278`, `analytics/page.tsx:46`, `actions/clients.ts:143`, `actions/automations.ts:138,151,319`, `actions/blog.ts:321,326`, `actions/gbp.ts:113,163,355,461`, `actions/photos.ts:282`, `actions/lsa-automation.ts:71` (join through `ClientAccount.lsaCustomerId`), `actions/vault.ts:444`, `actions/video-editor.ts:128`, `actions/highlights.ts:287`, and the client lists behind `actions/seo-fixes.ts`. Add a filtering test in each file's existing test where one exists. Schedulers, workers, MCP and REST are not touched. Grep the scheduler paths to confirm none of them call `getAgencyScope`.

- [ ] **Step 5: Verify in the browser**

With two agencies: switch to each and check Projects, Clients, Automations and each Tool; then collapse the rail and try mobile width; check light and dark. Confirm `/admin/users` and a CLIENT login show no switcher.

- [ ] **Step 6: Run the tests, then commit**

Run: `npx jest src/lib/agencies src/actions/__tests__`
Expected: PASS.

```bash
git add src
git commit -m "feat(agencies): add agency switcher and scope team lists"
```

### Task 6: WhatsApp provider per agency

**Files:**
- Modify: `src/lib/whatsapp/provider/whapi.ts`, `src/lib/whatsapp/provider/index.ts`, `src/lib/whatsapp/reconcile.ts`, `src/lib/whatsapp/agent-send.ts`, `src/actions/whatsapp.ts`, `src/app/api/whatsapp/groups/route.ts`, `src/app/api/whatsapp/send-media/route.ts`
- Test: `src/lib/whatsapp/provider/__tests__/provider-for-agency.test.ts`

**Interfaces:**
- Consumes: `getAgencyForProject`, `getConnectionSecrets` (Task 1).
- Produces: `getProviderForProject(projectId: string): Promise<WhatsappProvider>`, `getProviderForAgency(agencyId: string)`, `createWhapiProvider(token?: string)`, `listWhapiChatMessages(chatId, opts, token?)`. `getProvider()` stays as the house provider.
- Produces: `getAvailableGroups(projectId?: string)`.

- [ ] **Step 1: Write the failing tests**

```ts
it("the house agency uses the existing provider", async () => { /* getProviderForProject returns getProvider()'s result */ });
it("a white-label agency uses its own token", async () => { /* createWhapiProvider called with the secret */ });
it("two agencies get separate providers", async () => { /* different tokens, different instances */ });
it("a replaced token isn't served from cache", async () => { /* cache keyed by token */ });
it("a white-label agency with no connection throws and never uses the house provider", async () => {
  await expect(getProviderForProject("p1")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(houseProvider.sendTextToGroup).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/whatsapp/provider`
Expected: FAIL.

- [ ] **Step 3: Implement and switch callers**

Replace `getProvider()` with `getProviderForProject` at `agent-send.ts:204`, `actions/whatsapp.ts:117,302,529,569` and `send-media/route.ts:107`. `getAvailableGroups(projectId)` lists groups from that project's number, and the project WhatsApp settings pass the id. The sender phone for a white-label send comes from the connection's `label`. Reconcile resolves each group's token and passes it through, skipping groups whose agency has no connection.

- [ ] **Step 4: Run the tests, then commit**

Run: `npx jest src/lib/whatsapp src/actions/__tests__`
Expected: PASS, including the existing `agent-send` tests.

```bash
git add src
git commit -m "feat(whatsapp): resolve the WhatsApp number per agency"
```

### Task 7: What may be sent to agency groups

**Files:**
- Create: `src/lib/whatsapp/group-policy.ts`, `src/app/api/whatsapp/webhook/agency/[connectionId]/route.ts`
- Modify: `src/lib/whatsapp/agent-send.ts`, `src/actions/whatsapp.ts`, `src/app/api/whatsapp/send-media/route.ts`, `src/lib/whatsapp/whapi-webhook-handler.ts`, `src/components/chat/whatsapp-chat-panel.tsx`
- Test: `src/lib/whatsapp/__tests__/group-policy.test.ts`, cases in `agent-send.test.ts`, new `src/lib/whatsapp/__tests__/agency-webhook.test.ts`

**Interfaces:**
- Consumes: `getAgencyForProject`, `verifyWebhookToken` (Task 1); `getProviderForProject` (Task 6).
- Produces: `groupAllowsManualSend(projectId): Promise<boolean>`, `sendAgencyLeadMessage({ projectId, body }): Promise<AgentSendResult>`. `AgentSendCode` gains `"WHITE_LABEL_BLOCKED"`. `handleWhapiEvent(event, opts?: { agencyId?: string })`.

- [ ] **Step 1: Write the failing tests**

```ts
it("sendSystemMessageToProject is blocked for a white-label project", async () => {
  expect(await sendSystemMessageToProject({ projectId: "wl", body: "hi" })).toMatchObject({ ok: false, code: "WHITE_LABEL_BLOCKED" });
});
it("sendViaAgentKey is blocked for a white-label project", async () => { /* ... */ });
it("sendWhatsappMessage and pinWhatsappMessage are blocked for a white-label project", async () => { /* ... */ });
it("sendAgencyLeadMessage sends through the agency's number with the brand as sender", async () => { /* ... */ });
it("sendAgencyLeadMessage refuses a house project", async () => { /* ... */ });
it("house project sends are unchanged", async () => { /* ... */ });
it("/task and a pin reaction in a white-label group create no task but the message is stored", async () => { /* ... */ });
it("an agency webhook with a bad token gets 401", async () => { /* ... */ });
it("an agency status event updates its connection, not the default row", async () => {
  await handleWhapiEvent({ statuses: [{ status: "disconnected" }] }, { agencyId: "a1" });
  expect(db.whatsappConnection.upsert).not.toHaveBeenCalled();
  expect(markConnectionBroken).toHaveBeenCalledWith("a1", "WHATSAPP", expect.any(String));
});
it("an agency's event can't store messages for another agency's group", async () => { /* group's agency differs: skipped */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/whatsapp`
Expected: FAIL.

- [ ] **Step 3: Implement**

Policy check goes before the send in every manual and system path, in `sendSystemMessageToProject`, `sendViaAgentKey`, `sendWhatsappMessage`, `send-media` and `pinWhatsappMessage`. This covers `lead-digest`, `gbp/notify`, `lsa/notify` and `lsa/weekly-report` without touching them. The chat panel hides the composer and pin for these groups and says "Read only: this group uses the agency's number." Agency webhook route verifies the token and calls `handleWhapiEvent` with the agency id; it never logs message bodies or headers. Only the status events `disconnected`, `failed` and `logged_out` mark a connection broken; a connected status clears it.

- [ ] **Step 4: Run the tests, verify the read-only panel in light and dark, then commit**

Run: `npx jest src/lib/whatsapp src/actions/__tests__`
Expected: PASS.

```bash
git add src
git commit -m "feat(whatsapp): make agency groups read-only except lead messages"
```

### Task 8: CallRail client and linking

**Files:**
- Create: `src/lib/callrail/client.ts`, `src/lib/callrail/parse.ts`, `src/lib/callrail/message.ts`
- Modify: `src/actions/clients.ts`, `src/components/analytics/clients/ClientEditSheet.tsx`
- Test: `src/lib/callrail/__tests__/client.test.ts`, `parse.test.ts`, `message.test.ts`

**Interfaces:**
- Consumes: `getConnectionSecrets` (Task 1).
- Produces, in `client.ts` (base `https://api.callrail.com/v3`, header `Authorization: Token token="<key>"`, 15 s timeout): `listAccounts(apiKey)`, `listCompanies(apiKey, accountId)`, `getCall(apiKey, accountId, callId): Promise<CallrailCall>`, `listRecentCalls(apiKey, accountId, companyId, since: Date): Promise<CallrailCall[]>`. Requests pass `fields=company_id,source,source_name` in addition to defaults.
- Produces, in `parse.ts`: `type CallrailCall = { id: string; companyId: string; direction: string; answered: boolean | null; voicemail: boolean; customerName: string | null; customerPhone: string | null; source: string | null; startTime: string; recordingPlayer: string | null }`, `parseCall(raw: unknown): CallrailCall`, `callIdFromWebhook(body: unknown): string | null` (reads `resource_id`, then `id`).
- Produces, in `message.ts`: `formatLeadMessage(call: CallrailCall): string`.
- Produces: action `setClientCallrail(clientAccountId, { accountId, companyId, leadsEnabled })`.

- [ ] **Step 1: Capture real payloads**

CallRail's call and webhook fields aren't fully confirmed. Once a CallRail key is available, save one real `getCall` response and one post-call body, with names and numbers replaced, as `src/lib/callrail/__tests__/fixtures/`. Until then, write fixtures from the docs and mark the task "fixtures unverified" in the handoff.

- [ ] **Step 2: Write the failing tests**

```ts
it("parses a call", () => expect(parseCall(fixture).companyId).toBe("COM123"));
it("reads the id from resource_id or id", () => { /* both shapes; neither gives null */ });
it("formats the local time from the call's own offset", () => {
  const text = formatLeadMessage({ ...call, startTime: "2026-11-10T14:05:00.000-05:00" });
  expect(text).toContain("Nov 10, 2:05 PM");
});
it("marks a missed call and a voicemail", () => { /* first lines differ */ });
it("leaves out empty fields rather than printing null", () => {
  const text = formatLeadMessage({ ...call, customerName: null, recordingPlayer: null });
  expect(text).not.toMatch(/null|undefined/);
});
it("never mentions MagnetOS or Magnet Marketing", () => { /* ... */ });
it("setClientCallrail refuses a company already linked to another client", async () => { /* ... */ });
it("turning leads on stamps callrailLeadsEnabledAt once, off clears it", async () => { /* ... */ });
```

Exact message format:

```
New call lead
Name: <customerName>
Phone: <customerPhone>
Source: <source>
Time: <Nov 10, 2:05 PM>
Recording: <recordingPlayer>
```

The first line reads `Missed call lead` when `answered` is false and `Voicemail lead` when `voicemail` is true. Lines with no value are left out.

- [ ] **Step 3: Run them and confirm they fail**

Run: `npx jest src/lib/callrail`
Expected: FAIL.

- [ ] **Step 4: Implement**

Time comes from parsing the ISO string's own fields, not `new Date()`, so the client's offset is kept. The edit sheet shows a CallRail section only for white-label clients whose agency has a CallRail connection: company picker across accounts, and a "Send call leads to WhatsApp" toggle that warns if no group is linked.

- [ ] **Step 5: Run the tests, verify the sheet in light and dark, then commit**

Run: `npx jest src/lib/callrail`
Expected: PASS.

```bash
git add src
git commit -m "feat(callrail): add CallRail client and link clients to companies"
```

### Task 9: Leads to WhatsApp

**Files:**
- Create: `src/lib/callrail/leads.ts`, `src/lib/callrail/tick.ts`, `src/app/api/integrations/callrail/webhooks/[connectionId]/route.ts`
- Modify: `src/lib/scheduler.ts`, `src/lib/notifications/discord.ts`
- Test: `src/lib/callrail/__tests__/leads.test.ts`, `tick.test.ts`, `webhook.test.ts`

**Interfaces:**
- Consumes: `getCall`, `listRecentCalls`, `parseCall`, `callIdFromWebhook`, `formatLeadMessage` (Task 8); `sendAgencyLeadMessage` (Task 7); `verifyWebhookToken`, `getConnectionSecrets` (Task 1).
- Produces: `handleCall(agencyId: string, call: CallrailCall, now?: Date): Promise<"sent" | "waiting" | "skipped" | "failed">`, `tickCallrailLeads(now?: Date)`. Constants: `RECORDING_WAIT_MS = 30 * 60_000`, `POLL_WINDOW_MS = 2 * 60 * 60_000`. Discord channel key `agency-leads`, env `DISCORD_WEBHOOK_AGENCY_LEADS`.

- [ ] **Step 1: Write the failing tests**

```ts
it("skips a call that started before the toggle was turned on", async () => { /* no row, no send */ });
it("skips outbound calls", async () => { /* ... */ });
it("skips a company linked to another agency", async () => { /* ... */ });
it("skips an archived client", async () => { /* ... */ });
it("waits when there is no recording and the call is under 30 minutes old", async () => {
  expect(await handleCall("a1", noRecording, at(10))).toBe("waiting");
  expect(sendAgencyLeadMessage).not.toHaveBeenCalled();
});
it("sends with no recording once 30 minutes have passed", async () => { /* ... */ });
it("sends immediately once the recording exists", async () => { /* ... */ });
it("sends once when the webhook and tick race", async () => {
  db.callrailLead.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  await Promise.all([handleCall("a1", call), handleCall("a1", call)]);
  expect(sendAgencyLeadMessage).toHaveBeenCalledTimes(1);
});
it("records SKIPPED and alerts when no WhatsApp group is linked", async () => { /* ... */ });
it("records FAILED and alerts on a send failure, and doesn't resend", async () => { /* ... */ });
it("a SENDING row older than 10 minutes becomes FAILED, not resent", async () => { /* ... */ });
it("the webhook returns 401 for a bad token and doesn't call CallRail", async () => { /* ... */ });
it("the webhook returns 200 even when handling throws", async () => { /* ... */ });
it("the webhook ignores payload content and uses the fetched call", async () => { /* forged name in body isn't sent */ });
it("the tick continues to the next agency when one fails", async () => { /* ... */ });
it("the tick polls only enabled clients and logs no caller details", async () => { /* ... */ });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx jest src/lib/callrail/__tests__/leads src/lib/callrail/__tests__/tick src/lib/callrail/__tests__/webhook`
Expected: FAIL.

- [ ] **Step 3: Implement the pipeline**

`handleCall`: find the client by `callrailCompanyId` and agency; apply the skips; upsert the `CallrailLead` by `callId` as `PENDING`; decide waiting vs ready; claim with `updateMany({ where: { callId, status: "PENDING" }, data: { status: "SENDING" } })` and stop if `count` is 0; send; store `SENT`, `SKIPPED` or `FAILED`. The webhook route verifies the token, reads the call id, responds 200 at once, and runs `getCall` + `handleCall` without awaiting. `tickCallrailLeads` runs every 5 minutes: fail stale `SENDING` rows, then for each enabled client call `listRecentCalls` over `POLL_WINDOW_MS` (not before `callrailLeadsEnabledAt`) and run `handleCall`. Failures alert Discord with the client's name, never the caller's details. Register `*/5 * * * *` in `src/lib/scheduler.ts`.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx jest src/lib/callrail`
Expected: PASS.

- [ ] **Step 5: Test end to end before turning on any real client**

With the user: connect a test Whapi number and CallRail company, link a private test group, and make a test call. Expected: exactly one message within about 20 minutes, the recording link opens without a CallRail login (if it doesn't, stop and tell the user), and a repeat webhook sends nothing.

- [ ] **Step 6: Update the docs**

Add a "White-label agencies" section to `CLAUDE.md` (models, resolver rule, switcher, silence rules, webhook URLs) and add `DISCORD_WEBHOOK_AGENCY_LEADS` to its env list. Update the spec's status for the shipped steps.

- [ ] **Step 7: Commit**

```bash
git add src CLAUDE.md docs
git commit -m "feat(callrail): forward call leads to agency WhatsApp groups"
```

---

## Later steps (each gets its own plan)

- **Import list and Set up now:** CSV import under a chosen agency; a button that runs `enqueueProvisioning(projectId)` without the onboarding wizard. Plan this as soon as the Kogan client list arrives.
- **Agency Google logins:** per-agency `getGbpAccessToken`, `listLocations` cache, LSA `getAccessToken` and `mccId`, multi-token GBP loader. Removes the house-only filters from Task 2.
- **CallRail in reporting:** `callrail_calls` in magnet, KPIs and project Analytics.
- **Branded reports:** after Bryce confirms what the Kogan owner expects.
