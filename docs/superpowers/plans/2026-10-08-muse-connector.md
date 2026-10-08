# Muse Connector v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-client, key-scoped REST API (`/api/muse/v1/*`) that a client's Muse reads (tasks, client details, forms, knowledge) and writes to (complete / note / stalled), plus key management in Project Settings.

**Architecture:** Pure helpers in `src/lib/muse/` (token, status, serializers, schemas, rate limit) are unit tested; a single `withMuse()` route wrapper does auth → rate limit → handler → audit → security headers; thin route files call it. Keys + audit rows live in two new Prisma tables.

**Tech Stack:** Next.js 16 route handlers, Prisma 7, zod, ioredis (via `getRedisConnection`), Jest.

Spec: `docs/superpowers/specs/2026-10-08-muse-connector-design.md`.

## Global Constraints

- Token format `mmk_live_` + 32 random bytes base64url; stored as sha256 hex; Bearer header only.
- Rate limits per project: reads 120/min; writes 10/min and 60/hour.
- Body ≤ 16 KB; file URLs `https:` only; ≤ 10 files.
- Never return `OverviewCredential` rows or `CREDENTIAL_SECTIONS` keys; drop comments containing `[INTERNAL]`.
- Foreign/unknown ids → 404. Errors `{ error: { code, message } }`.
- Headers on every response: `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
- Migration is additive and is NOT applied to the shared DB without explicit user approval.
- No commits unless the user asks (CLAUDE.md).

---

### Task 1: Schema + migration
**Files:** Modify `prisma/schema.prisma` (MuseKey, MuseAuditLog, back-relations on Project + User). Create `prisma/migrations/20261009000000_muse_connector/migration.sql` via `prisma migrate diff --from-schema-datasource ... --to-schema-datamodel ... --script` (no apply). Run `npx prisma generate`.

### Task 2: Pure helpers + tests
**Files:** `src/lib/muse/token.ts` (`generateMuseToken(): {token, hash, prefix}`, `hashMuseToken(t)`, `readBearer(req)`, `isKeyUsable(key, now)`), `status.ts` (`taskStatus(columnName, columnPosition, firstPosition)`, `isDoneColumnName`), `serializers.ts` (`stripCredentialSections(sd)`, `isInternalComment(text)`), `schemas.ts` (zod: complete/note/stalled), `rate-limit.ts` (`checkMuseRateLimit(projectId, kind, now)` with Redis + memory). Tests in `src/lib/muse/__tests__/`.

### Task 3: Request pipeline
**Files:** `src/lib/muse/http.ts` (`museJson`, `museError`), `auth.ts` (`authenticateMuse(req)` → `{key, projectId}`), `audit.ts` (`writeAudit`), `idempotency.ts`, `pipeline.ts` (`withMuse(kind, handler)`), `bot-user.ts` (`getMuseBotUserId()`).

### Task 4: Read endpoints
**Files:** `src/lib/muse/reads.ts` + routes `me`, `tasks`, `tasks/[taskId]`, `client-details`, `forms`, `knowledge`.

### Task 5: Write endpoints
**Files:** `src/lib/muse/writes.ts` (`completeTask`, `addNote`, `markStalled`) + routes `tasks/[taskId]/{complete,note,stalled}`.

### Task 6: OpenAPI document
**Files:** `src/lib/muse/openapi.ts` + `src/app/api/muse/v1/openapi.json/route.ts` (public).

### Task 7: Key management UI
**Files:** `src/actions/muse-keys.ts` (`listMuseKeys`, `createMuseKey`, `revokeMuseKey`, `rotateMuseKey`, `listMuseActivity`; admin/manager), `src/components/project/settings/MuseConnectorCard.tsx`, mount in `src/app/(dashboard)/projects/[projectId]/settings/page.tsx`.

### Task 8: MCP small items
**Files:** `src/app/api/mcp/route.ts` (`clientAccountId` in search/get; new `update_client_details`), `src/components/admin/api-docs-content.tsx` (count + grid), `MM-Task-Tracker.md`, CLAUDE.md section.

### Task 9: Verify
`npx jest src/lib/muse`, `npx tsc --noEmit`, `npm run lint` on touched files.
