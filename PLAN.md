# MagnetOS Agents Module — Phase 0 Proposal

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a full AI Agents module to MagnetOS that lets agencies create Client brand profiles, spin up specialized AI Agents per client, chat with them, manage a Knowledge Base, run skills, and monitor a live task queue — without touching any existing features.

**Architecture:** Standalone module under `/agents` routes using the existing App Router + Server Actions + Prisma + shadcn/ui patterns. Background jobs run via BullMQ workers started in-process from `instrumentation.ts` (same pattern as the existing node-cron scheduler). All AI provider calls go through a unified `LLMProvider` interface with Anthropic as the default.

**Tech Stack (new additions):** BullMQ + ioredis, openai SDK (OpenAI + OpenRouter via compatible API), voyageai, pgvector (`Unsupported("vector(1024)")` in Prisma), pdf-parse, mammoth, xlsx (SheetJS), ffmpeg-static + OpenAI Whisper, tiktoken, Node.js built-in `crypto` (AES-256-GCM)

---

## Phase 0 — Decisions

Answer the four required proposal questions before any code is written.

---

### Decision 1: Final Dependency Versions

| Package | Version | Purpose |
|---------|---------|---------|
| `bullmq` | `^5.56.0` | Agent task queue |
| `ioredis` | `^5.6.0` | BullMQ peer dependency (Redis client) |
| `openai` | `^4.103.0` | OpenAI provider + OpenRouter via `baseURL` override (v5 is still beta, skip it) |
| `voyageai` | `^0.0.5` | Voyage AI embeddings (`voyage-3`, 1024-dim) |
| `pdf-parse` | `^1.1.1` | PDF → text extraction |
| `mammoth` | `^1.8.0` | DOCX → HTML/text extraction |
| `xlsx` | `^0.18.5` | SheetJS — Excel/XLSX parsing |
| `ffmpeg-static` | `^5.2.0` | Bundled ffmpeg binary for video → audio |
| `tiktoken` | `^1.0.21` | Token counting for chunking (cl100k_base; accurate for GPT, close enough for Claude) |
| `jest` | `^29.7.0` | Unit test runner (devDep — no test framework currently in project) |
| `ts-jest` | `^29.2.0` | TypeScript transformer for Jest (devDep) |
| `@types/jest` | `^29.5.14` | Jest type defs (devDep) |
| `@types/pdf-parse` | `^1.1.4` | Type defs (devDep) |
| `@types/mammoth` | `^1.0.0` | Type defs (devDep) |
| `@types/ffmpeg-static` | latest | Type defs (devDep) |

**Notes:**
- `@anthropic-ai/sdk` is already in `package.json@^0.82.0` — no upgrade needed; use it for Anthropic provider.
- No separate package for OpenRouter — use `openai` SDK with `baseURL: 'https://openrouter.ai/api/v1'`.
- Node.js built-in `crypto` module handles AES-256-GCM — no extra package.
- `voyageai` fallback: if `VOYAGE_API_KEY` is not set, fall back to OpenAI `text-embedding-3-small` with `dimensions: 1024` (OpenAI supports dimension truncation). The `vector(1024)` column works for both.

---

### Decision 2: BullMQ Workers — In-Process (Recommended)

**Recommendation: Run BullMQ workers in-process, started from `instrumentation.ts`.**

**Justification:**

1. **Consistent with existing patterns.** The app already runs `node-cron` and the WhatsApp baileys socket in-process via `instrumentation.ts`. Adding BullMQ workers follows the same pattern — no new concepts.

2. **Railway constraint.** The app deploys as a single Docker container on Railway. A separate worker process would require either: (a) a second Railway service with its own deploy config, or (b) a `Procfile`-style multi-process setup. Both add operational overhead for no gain right now.

3. **I/O-bound workloads.** Ingestion workers (PDF parsing, embedding calls), memory extraction (Haiku API calls), and skill runners (LLM calls) are all network I/O-bound. They will not starve the HTTP server's event loop.

4. **Exception — video transcoding.** `ffmpeg` is CPU-bound. Mitigation: run ffmpeg via `child_process.spawn` (already async in Node), and add an admin toggle `AGENTS_VIDEO_INGESTION_ENABLED` to disable it by default.

5. **Clean extraction path.** Workers live in `src/lib/agents/workers/`. If they ever need extraction to a separate process, only `instrumentation.ts` changes — no worker code changes.

**Worker files started in `instrumentation.ts`:**
- `ingestion.worker.ts` — processes `doc-ingestion` queue (PDF, DOCX, URL, video)
- `skill.worker.ts` — processes `skill-run` queue (agent task jobs)
- `memory.worker.ts` — processes `memory-extract` + `conversation-summarize` queues (Haiku background jobs)

---

### Decision 3: pgvector Migration Without Breaking Prisma Generate

**The challenge:** Prisma doesn't natively support pgvector's `vector(n)` type. Using `Unsupported("vector(1024)")` in the schema excludes the field from typed CRUD but includes it in the generated migration SQL. `prisma generate` succeeds. All vector queries use `prisma.$queryRaw`.

**Step-by-step migration procedure:**

1. Add `embedding Unsupported("vector(1024)")?` to `KnowledgeChunk` in `prisma/schema.prisma`.
2. Run `npx prisma migrate dev --name add_agents_module --create-only` (the `--create-only` flag generates SQL without applying it).
3. **Manually edit** the generated migration file (`prisma/migrations/YYYYMMDDHHMMSS_add_agents_module/migration.sql`) to prepend:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```
   And append (after the `KnowledgeChunk` table is created):
   ```sql
   CREATE INDEX ON "KnowledgeChunk" USING hnsw (embedding vector_cosine_ops);
   ```
4. Run `npx prisma migrate dev` (or `npx prisma migrate deploy` in production) to apply the edited migration.
5. Run `npx prisma generate` — succeeds cleanly because `Unsupported()` is a valid Prisma schema type.

**All vector similarity search uses raw SQL:**
```typescript
const chunks = await prisma.$queryRaw<KnowledgeChunkRow[]>`
  SELECT id, content, metadata, "tokenCount",
         1 - (embedding <=> ${embedding}::vector) AS similarity
  FROM "KnowledgeChunk"
  WHERE "clientId" = ${clientId}
  ORDER BY embedding <=> ${embedding}::vector
  LIMIT ${k}
`;
```

**Railway + plain PostgreSQL note:** Railway's managed Postgres plugin (the default `railway/postgresql` image) ships with pgvector pre-installed as of 2024. The `CREATE EXTENSION IF NOT EXISTS vector;` in the migration will succeed with no extra setup needed on Railway.

For **local development**, the standard `postgres` Docker image does NOT include pgvector. Update `docker-compose.yml` to use the pgvector-bundled image instead:
```yaml
image: pgvector/pgvector:pg17-alpine   # instead of postgres:alpine
```
No other changes needed — the image is a drop-in replacement.

---

### Decision 4: Deviations from Spec

#### 4A — ApiKey Model Naming Conflict ⚠️ (Required Fix)

**Problem:** The existing schema already has `model ApiKey` with fields `name`, `key`, `createdById` (for internal app API keys). The spec adds a new `ApiKey` model with completely different fields (`provider`, `encryptedKey`, `keyName`, `isDefault`) for AI provider keys. These names collide.

**Resolution:** Rename the existing `ApiKey` → `AgentAccessKey` (preserving semantics — these are access keys for the MCP API, not AI provider keys). The spec's new model keeps the name `ApiKey`.

Changes needed in the same migration:
- `model ApiKey` → `model AgentAccessKey` in `prisma/schema.prisma`
- User relation: `apiKeys ApiKey[]` → `agentAccessKeys AgentAccessKey[]` in User model
- Update `src/actions/api-keys.ts` to use `prisma.agentAccessKey` instead of `prisma.apiKey`
- Update any other files referencing `prisma.apiKey`

#### 4B — No Existing Test Framework

The project has no test runner configured. The spec asks for unit tests. Adding Jest + ts-jest as devDependencies with a `jest.config.ts` at the root. Tests live in `src/lib/agents/__tests__/`.

#### 4C — Testing Framework for Agent Loop

The spec asks for "integration test for the full agent loop with a mocked provider." Jest with manual mocks for the LLM provider is sufficient — no real API calls in tests.

#### 4D — Feature Flag for Sidebar

`AGENTS_MODULE_ENABLED` env var defaults to `false`. Sidebar entry and all `/agents` routes check this flag. When false: sidebar entry hidden, routes return 404 (not 403 — don't reveal the module exists).

#### 4E — Redis for Railway (Local vs Production)

`docker-compose.yml` gets a Redis service for local dev. For Railway, document that a Redis add-on (Upstash Redis or Railway's managed Redis) must be provisioned and its URL set as `REDIS_URL`. BullMQ falls back to `redis://localhost:6379` if `REDIS_URL` is not set (development only).

#### 4F — Video Ingestion CPU Guard

`AGENTS_VIDEO_INGESTION_ENABLED` env var defaults to `false`. Video upload UI shows a notice when disabled. This prevents Railway's shared CPU from being starved by ffmpeg during initial phases.

---

## Phase Roadmap (High-Level)

| Phase | What it builds | Stop condition |
|-------|---------------|----------------|
| 1 | Foundation: schema, Redis, API key UI, Client CRUD, sidebar, route protection | Client list visible, non-admins get 403 |
| 2 | Knowledge base: file upload, ingestion pipeline, chunking, embeddings, pgvector | PDF uploaded → chunks in DB with embeddings |
| 3 | Agent + chat + RAG + prompt caching | Chat works, RAG retrieves, cost tracked, cache hits visible |
| 4 | Memory + conversation compression | Memories extracted, injected into future turns, long convos compress |
| 5 | No-code skills (PROMPT_ONLY + HTTP with SSRF guard) | Custom skill created, attached to agent, agent uses it |
| 6 | Multi-provider (OpenAI + OpenRouter) | Agent switches to GPT-5 and OpenRouter model, chat works |
| 7 | Task queue monitor UI | Live task list, cancel/retry working |
| 8 | Video ingestion (ffmpeg + Whisper) | 2-minute video transcribed and ingested |
| 9 | Polish: per-client dashboard, content library, error boundaries, audit log | All dashboards render, audit log captures actions |

---

## Detailed Implementation Plan — Phase 1: Foundation

### File Map

**New files:**
```
prisma/migrations/YYYYMMDDHHMMSS_add_agents_module/migration.sql
docker-compose.yml                          (new or update if exists)
.env.example                               (update with new vars)
src/types/agents.ts                        (all agent module types)
src/lib/agents/security/crypto.ts          (AES-256-GCM key encryption)
src/lib/agents/queue.ts                    (BullMQ queue setup)
src/lib/agents/workers/ingestion.worker.ts (stub, started in instrumentation)
src/lib/agents/workers/skill.worker.ts     (stub)
src/lib/agents/workers/memory.worker.ts    (stub)
src/actions/agents/api-keys.ts             (AI provider key CRUD server actions)
src/actions/agents/clients.ts              (Client CRUD server actions)
src/app/(dashboard)/agents/page.tsx        (Agents home — client list)
src/app/(dashboard)/agents/layout.tsx      (role guard: ADMIN + MANAGER only)
src/app/(dashboard)/agents/clients/new/page.tsx
src/app/(dashboard)/agents/clients/[clientId]/page.tsx
src/app/(dashboard)/agents/clients/[clientId]/settings/page.tsx
src/app/(dashboard)/agents/clients/[clientId]/knowledge/page.tsx       (placeholder)
src/app/(dashboard)/agents/clients/[clientId]/agents/new/page.tsx      (placeholder)
src/app/(dashboard)/agents/clients/[clientId]/agents/[agentId]/page.tsx (placeholder)
src/app/(dashboard)/agents/clients/[clientId]/conversations/page.tsx    (placeholder)
src/app/(dashboard)/agents/skills/page.tsx        (placeholder)
src/app/(dashboard)/agents/tasks/page.tsx          (placeholder)
src/app/(dashboard)/agents/settings/api-keys/page.tsx
src/app/(dashboard)/agents/settings/models/page.tsx (placeholder)
src/components/agents/ClientCard.tsx
src/components/agents/ClientForm.tsx
src/components/agents/ApiKeyForm.tsx
src/lib/agents/__tests__/crypto.test.ts
```

**Modified files:**
```
prisma/schema.prisma                       (rename ApiKey → AgentAccessKey; add all agent models)
src/actions/api-keys.ts                    (update prisma.apiKey → prisma.agentAccessKey)
src/components/shared/sidebar.tsx          (add Agents entry for ADMIN + MANAGER)
instrumentation.ts                         (start BullMQ workers)
next.config.ts                             (add serverExternalPackages for bullmq/ioredis if needed)
```

---

### Task 1: Rename existing ApiKey model + add agent models to schema

**Files:**
- Modify: `prisma/schema.prisma`
- Modify: `src/actions/api-keys.ts`

- [ ] **Step 1: Rename `ApiKey` to `AgentAccessKey` in schema**

In `prisma/schema.prisma`, change:
```prisma
model ApiKey {
  id          String    @id @default(cuid())
  name        String
  key         String    @unique
  createdById String
  lastUsedAt  DateTime?
  createdAt   DateTime  @default(now())

  createdBy   User      @relation("ApiKeyCreator", fields: [createdById], references: [id], onDelete: Cascade)

  @@index([key])
}
```
To:
```prisma
model AgentAccessKey {
  id          String    @id @default(cuid())
  name        String
  key         String    @unique
  createdById String
  lastUsedAt  DateTime?
  createdAt   DateTime  @default(now())

  createdBy   User      @relation("AgentAccessKeyCreator", fields: [createdById], references: [id], onDelete: Cascade)

  @@index([key])
}
```

And on the `User` model, change:
```prisma
apiKeys  ApiKey[]  @relation("ApiKeyCreator")
```
To:
```prisma
agentAccessKeys  AgentAccessKey[]  @relation("AgentAccessKeyCreator")
```

- [ ] **Step 2: Add new agent models to schema**

Append to `prisma/schema.prisma` (after the WhatsApp section):

```prisma
// ─── Agents Module ────────────────────────────────────────────────────────────

enum AiProvider {
  ANTHROPIC
  OPENAI
  OPENROUTER
}

model ApiKey {
  id           String     @id @default(cuid())
  provider     AiProvider
  keyName      String
  encryptedKey String     @db.Text
  isDefault    Boolean    @default(false)
  createdById  String
  createdBy    User       @relation("AiApiKeyCreator", fields: [createdById], references: [id])
  createdAt    DateTime   @default(now())

  @@unique([provider, keyName])
}

model Client {
  id              String   @id @default(cuid())
  name            String
  slug            String   @unique
  slogan          String?
  websiteUrl      String?
  description     String?
  primaryColor    String?
  secondaryColor  String?
  accentColor     String?
  fontPrimary     String?
  fontSecondary   String?
  toneOfVoice     String?  @db.Text
  targetAudience  String?  @db.Text
  forbiddenTopics String[]
  logoUrl         String?
  createdById     String
  createdBy       User     @relation("ClientCreator", fields: [createdById], references: [id])
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  agents        Agent[]
  documents     KnowledgeDocument[]
  conversations AgentConversation[]
  skillRuns     SkillRun[]
  memories      AgentMemory[]

  @@index([slug])
}

model Agent {
  id               String      @id @default(cuid())
  clientId         String
  client           Client      @relation(fields: [clientId], references: [id], onDelete: Cascade)
  name             String
  role             String
  description      String?
  systemPrompt     String      @db.Text
  avatarEmoji      String?     @default("🤖")
  provider         AiProvider  @default(ANTHROPIC)
  model            String
  fallbackProvider AiProvider?
  fallbackModel    String?
  temperature      Float       @default(1.0)
  maxTokens        Int         @default(4096)
  utilityModel     String      @default("claude-haiku-4-5-20251001")
  utilityProvider  AiProvider  @default(ANTHROPIC)
  enableMemory     Boolean     @default(true)
  enableRag        Boolean     @default(true)
  enableToolUse    Boolean     @default(true)
  maxIterations    Int         @default(10)
  maxTokensPerRun  Int         @default(50000)
  maxCostPerRunCents Int       @default(500)
  enabled          Boolean     @default(true)
  createdAt        DateTime    @default(now())
  updatedAt        DateTime    @updatedAt

  skills        AgentSkill[]
  conversations AgentConversation[]
  memories      AgentMemory[]
  skillRuns     SkillRun[]

  @@index([clientId])
}

enum DocSourceType { URL PDF DOCX XLSX TXT VIDEO AUDIO IMAGE PASTED }
enum DocStatus { QUEUED PROCESSING READY FAILED }

model KnowledgeDocument {
  id               String        @id @default(cuid())
  clientId         String
  client           Client        @relation(fields: [clientId], references: [id], onDelete: Cascade)
  sourceType       DocSourceType
  sourceRef        String
  title            String
  originalFilePath String?
  mimeType         String?
  sizeBytes        Int?
  status           DocStatus     @default(QUEUED)
  error            String?
  tokenCount       Int?
  chunkCount       Int?
  processedAt      DateTime?
  createdById      String
  createdBy        User          @relation("KbDocCreator", fields: [createdById], references: [id])
  createdAt        DateTime      @default(now())

  chunks KnowledgeChunk[]

  @@index([clientId, status])
}

model KnowledgeChunk {
  id          String                      @id @default(cuid())
  documentId  String
  document    KnowledgeDocument           @relation(fields: [documentId], references: [id], onDelete: Cascade)
  clientId    String
  chunkIndex  Int
  content     String                      @db.Text
  tokenCount  Int
  embedding   Unsupported("vector(1024)")?
  metadata    Json?
  contentHash String
  createdAt   DateTime                    @default(now())

  @@index([clientId])
  @@index([documentId])
  @@unique([documentId, chunkIndex])
}

model AgentConversation {
  id                   String   @id @default(cuid())
  clientId             String
  client               Client   @relation(fields: [clientId], references: [id], onDelete: Cascade)
  agentId              String
  agent                Agent    @relation(fields: [agentId], references: [id], onDelete: Cascade)
  title                String?
  summary              String?  @db.Text
  summaryUpToMessageId String?
  startedById          String
  startedBy            User     @relation("ConversationStarter", fields: [startedById], references: [id])
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt

  messages  AgentMessage[]
  skillRuns SkillRun[]

  @@index([clientId, agentId])
}

enum MessageRole { USER ASSISTANT TOOL SYSTEM }

model AgentMessage {
  id             String            @id @default(cuid())
  conversationId String
  conversation   AgentConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  role           MessageRole
  content        String            @db.Text
  toolCalls      Json?
  toolResults    Json?
  inputTokens    Int?
  outputTokens   Int?
  cachedTokens   Int?
  costCents      Int?
  modelUsed      String?
  createdAt      DateTime          @default(now())

  @@index([conversationId])
}

enum MemoryType { PREFERENCE CORRECTION FACT STYLE_RULE FORBIDDEN }

model AgentMemory {
  id              String     @id @default(cuid())
  clientId        String
  client          Client     @relation(fields: [clientId], references: [id], onDelete: Cascade)
  agentId         String?
  agent           Agent?     @relation(fields: [agentId], references: [id], onDelete: Cascade)
  memoryType      MemoryType
  content         String     @db.Text
  confidence      Float      @default(0.5)
  sourceMessageId String?
  active          Boolean    @default(true)
  createdAt       DateTime   @default(now())
  updatedAt       DateTime   @updatedAt

  @@index([clientId, agentId, active])
}

enum SkillType { BUILT_IN PROMPT_ONLY HTTP }
enum RunStatus { QUEUED RUNNING COMPLETED FAILED CANCELLED TIMEOUT }

model Skill {
  id               String      @id @default(cuid())
  name             String      @unique
  displayName      String
  description      String      @db.Text
  skillType        SkillType
  isBuiltIn        Boolean     @default(false)
  promptTemplate   String?     @db.Text
  outputSchema     Json?
  httpMethod       String?
  httpUrlTemplate  String?
  httpHeaders      Json?
  httpBodyTemplate String?     @db.Text
  httpAuthType     String?
  inputSchema      Json
  estimatedCostCents Int?
  maxExecutionMs   Int         @default(60000)
  providerOverride AiProvider?
  modelOverride    String?
  enabled          Boolean     @default(true)
  createdById      String?
  createdBy        User?       @relation("SkillCreator", fields: [createdById], references: [id])
  createdAt        DateTime    @default(now())
  updatedAt        DateTime    @updatedAt

  agentSkills AgentSkill[]
  runs        SkillRun[]
}

model AgentSkill {
  id      String  @id @default(cuid())
  agentId String
  agent   Agent   @relation(fields: [agentId], references: [id], onDelete: Cascade)
  skillId String
  skill   Skill   @relation(fields: [skillId], references: [id], onDelete: Cascade)
  enabled Boolean @default(true)
  config  Json?

  @@unique([agentId, skillId])
}

model SkillRun {
  id             String             @id @default(cuid())
  clientId       String
  client         Client             @relation(fields: [clientId], references: [id], onDelete: Cascade)
  agentId        String?
  agent          Agent?             @relation(fields: [agentId], references: [id])
  conversationId String?
  conversation   AgentConversation? @relation(fields: [conversationId], references: [id])
  skillId        String?
  skill          Skill?             @relation(fields: [skillId], references: [id])
  skillName      String
  input          Json
  output         Json?
  status         RunStatus          @default(QUEUED)
  error          String?            @db.Text
  queuedAt       DateTime           @default(now())
  startedAt      DateTime?
  completedAt    DateTime?
  durationMs     Int?
  tokensUsed     Int?
  costCents      Int?
  queueJobId     String?

  @@index([clientId, status])
  @@index([status, queuedAt])
}

model ContentOutput {
  id             String   @id @default(cuid())
  clientId       String
  agentId        String?
  conversationId String?
  skillRunId     String?
  contentType    String
  title          String
  body           String?  @db.Text
  filePath       String?
  metadata       Json?
  userFeedback   String?
  userEdits      String?  @db.Text
  createdAt      DateTime @default(now())

  @@index([clientId])
}
```

Also add back-references on `User` (append to the User model's relation list):
```prisma
  aiApiKeys           ApiKey[]            @relation("AiApiKeyCreator")
  createdClients      Client[]            @relation("ClientCreator")
  kbDocuments         KnowledgeDocument[] @relation("KbDocCreator")
  startedConversations AgentConversation[] @relation("ConversationStarter")
  createdSkills       Skill[]             @relation("SkillCreator")
```

- [ ] **Step 3: Update `src/actions/api-keys.ts` to use `agentAccessKey`**

In `src/actions/api-keys.ts`, replace all occurrences of `prisma.apiKey` with `prisma.agentAccessKey`. Also update any `ApiKeyCreator` relation name references to `AgentAccessKeyCreator`.

- [ ] **Step 4: Generate migration (create-only, then edit)**

```bash
npx prisma migrate dev --name add_agents_module --create-only
```

Expected output: `prisma/migrations/YYYYMMDDHHMMSS_add_agents_module/migration.sql` created.

- [ ] **Step 5: Edit the migration to add pgvector extension and HNSW index**

Open the generated `migration.sql`. Prepend at the very top (before any `CREATE TABLE`):
```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Append at the bottom (after `CREATE TABLE "KnowledgeChunk"`):
```sql
CREATE INDEX ON "KnowledgeChunk" USING hnsw (embedding vector_cosine_ops);
```

Also ensure the migration contains a `RENAME TABLE "ApiKey" TO "AgentAccessKey"` — if Prisma generated a DROP/CREATE instead, replace it with:
```sql
ALTER TABLE "ApiKey" RENAME TO "AgentAccessKey";
```

- [ ] **Step 6: Apply migration and regenerate client**

```bash
npx prisma migrate dev
npx prisma generate
```

Expected: migration applies, `prisma generate` outputs `✔ Generated Prisma Client` with no errors.

- [ ] **Step 7: Verify existing app still works**

```bash
npm run build
```

Expected: build succeeds with no type errors related to `ApiKey`/`AgentAccessKey`.

- [ ] **Step 8: Commit**

```bash
git add prisma/schema.prisma prisma/migrations src/actions/api-keys.ts
git commit -m "agents: rename ApiKey→AgentAccessKey, add all agent module models + pgvector"
```

---

### Task 2: Install new dependencies + update docker-compose

**Files:**
- Modify: `package.json` (via npm install)
- Create/Modify: `docker-compose.yml`
- Modify: `.env.example`

- [ ] **Step 1: Install production dependencies**

```bash
npm install bullmq ioredis openai voyageai pdf-parse mammoth xlsx ffmpeg-static tiktoken
```

Expected: packages installed, `package.json` updated with versions from Decision 1.

- [ ] **Step 2: Install dev dependencies**

```bash
npm install --save-dev jest ts-jest @types/jest @types/pdf-parse @types/mammoth jest-environment-node
```

Expected: devDependencies updated.

- [ ] **Step 3: Create jest.config.ts**

Create `jest.config.ts` at the project root:
```typescript
import type { Config } from 'jest'

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs' } }],
  },
}

export default config
```

- [ ] **Step 4: Add test script to package.json**

In `package.json`, add to `scripts`:
```json
"test": "jest"
```

- [ ] **Step 5: Create or update docker-compose.yml**

Create `docker-compose.yml` at the project root:
```yaml
version: '3.8'
services:
  postgres:
    image: pgvector/pgvector:pg17-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: mm_tracker
    ports:
      - '5432:5432'
    volumes:
      - postgres_data:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine
    ports:
      - '6379:6379'
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes

volumes:
  postgres_data:
  redis_data:
```

Note: the `postgres` service is only needed for local dev if you don't have a local Postgres with pgvector already. Railway uses its own managed Postgres — do not use this service config for Railway.

- [ ] **Step 6: Update .env.example**

Add to `.env.example`:
```env
# Agents module
AGENTS_MODULE_ENABLED=false
AGENTS_VIDEO_INGESTION_ENABLED=false
REDIS_URL=redis://localhost:6379
AGENT_ENCRYPTION_KEY=  # 32-byte hex string: openssl rand -hex 32
VOYAGE_API_KEY=        # from voyageai.com
OPENAI_API_KEY=        # from platform.openai.com
OPENROUTER_API_KEY=    # from openrouter.ai (Phase 6)
```

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json jest.config.ts docker-compose.yml .env.example
git commit -m "agents: install dependencies, add Redis to docker-compose, update env.example"
```

---

### Task 3: AES-256-GCM crypto utility

**Files:**
- Create: `src/lib/agents/security/crypto.ts`
- Create: `src/lib/agents/__tests__/crypto.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/lib/agents/__tests__/crypto.test.ts`:
```typescript
import { encryptKey, decryptKey } from '@/lib/agents/security/crypto'

describe('encryptKey / decryptKey', () => {
  const testKey = 'sk-ant-test-key-1234567890abcdef'

  beforeAll(() => {
    process.env.AGENT_ENCRYPTION_KEY = 'a'.repeat(64) // 32 bytes hex
  })

  it('round-trips a key correctly', () => {
    const encrypted = encryptKey(testKey)
    expect(encrypted).not.toBe(testKey)
    expect(decryptKey(encrypted)).toBe(testKey)
  })

  it('produces different ciphertext each time (random IV)', () => {
    const enc1 = encryptKey(testKey)
    const enc2 = encryptKey(testKey)
    expect(enc1).not.toBe(enc2)
  })

  it('throws if AGENT_ENCRYPTION_KEY is missing', () => {
    const original = process.env.AGENT_ENCRYPTION_KEY
    delete process.env.AGENT_ENCRYPTION_KEY
    expect(() => encryptKey(testKey)).toThrow('AGENT_ENCRYPTION_KEY')
    process.env.AGENT_ENCRYPTION_KEY = original
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- --testPathPattern=crypto
```

Expected: FAIL with `Cannot find module '@/lib/agents/security/crypto'`

- [ ] **Step 3: Implement crypto.ts**

Create `src/lib/agents/security/crypto.ts`:
```typescript
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const TAG_LENGTH = 16

function getEncryptionKey(): Buffer {
  const hex = process.env.AGENT_ENCRYPTION_KEY
  if (!hex) throw new Error('AGENT_ENCRYPTION_KEY environment variable is not set')
  if (hex.length !== 64) throw new Error('AGENT_ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
  return Buffer.from(hex, 'hex')
}

export function encryptKey(plaintext: string): string {
  const key = getEncryptionKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  // Format: iv(hex):tag(hex):ciphertext(hex)
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

export function decryptKey(encoded: string): string {
  const key = getEncryptionKey()
  const parts = encoded.split(':')
  if (parts.length !== 3) throw new Error('Invalid encrypted key format')
  const [ivHex, tagHex, ciphertextHex] = parts
  const iv = Buffer.from(ivHex, 'hex')
  const tag = Buffer.from(tagHex, 'hex')
  const ciphertext = Buffer.from(ciphertextHex, 'hex')
  const decipher = createDecipheriv(ALGORITHM, key, iv)
  decipher.setAuthTag(tag)
  return decipher.update(ciphertext).toString('utf8') + decipher.final('utf8')
}

export function maskKey(plaintext: string): string {
  if (plaintext.length <= 8) return '***'
  return plaintext.slice(0, 7) + '...' + plaintext.slice(-4)
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npm test -- --testPathPattern=crypto
```

Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/security/crypto.ts src/lib/agents/__tests__/crypto.test.ts
git commit -m "agents: add AES-256-GCM key encryption utility with tests"
```

---

### Task 4: BullMQ queue setup + worker stubs

**Files:**
- Create: `src/lib/agents/queue.ts`
- Create: `src/lib/agents/workers/ingestion.worker.ts`
- Create: `src/lib/agents/workers/skill.worker.ts`
- Create: `src/lib/agents/workers/memory.worker.ts`
- Modify: `instrumentation.ts`

- [ ] **Step 1: Create queue.ts**

Create `src/lib/agents/queue.ts`:
```typescript
import { Queue } from 'bullmq'
import IORedis from 'ioredis'

let connection: IORedis | null = null

export function getRedisConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
    })
  }
  return connection
}

export const docIngestionQueue = new Queue('doc-ingestion', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
})

export const skillRunQueue = new Queue('skill-run', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 1 },
})

export const memoryQueue = new Queue('memory', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2 },
})
```

- [ ] **Step 2: Create worker stubs**

Create `src/lib/agents/workers/ingestion.worker.ts`:
```typescript
import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startIngestionWorker() {
  const worker = new Worker(
    'doc-ingestion',
    async (job) => {
      console.log('[ingestion-worker] job received:', job.name, job.id)
      // Phase 2: implement PDF, DOCX, URL, video ingestion
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[ingestion-worker] failed:', job?.id, err))
  return worker
}
```

Create `src/lib/agents/workers/skill.worker.ts`:
```typescript
import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startSkillWorker() {
  const worker = new Worker(
    'skill-run',
    async (job) => {
      console.log('[skill-worker] job received:', job.name, job.id)
      // Phase 5: implement skill execution
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[skill-worker] failed:', job?.id, err))
  return worker
}
```

Create `src/lib/agents/workers/memory.worker.ts`:
```typescript
import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startMemoryWorker() {
  const worker = new Worker(
    'memory',
    async (job) => {
      console.log('[memory-worker] job received:', job.name, job.id)
      // Phase 4: implement memory extraction + conversation summarization
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[memory-worker] failed:', job?.id, err))
  return worker
}
```

- [ ] **Step 3: Start workers in instrumentation.ts**

Read the existing `instrumentation.ts` first, then add worker startup after the existing `register` export body. The workers should only start when `AGENTS_MODULE_ENABLED=true`:

```typescript
// Add to the existing register() function body, after existing WhatsApp + scheduler code:
if (process.env.AGENTS_MODULE_ENABLED === 'true') {
  const { startIngestionWorker } = await import('@/lib/agents/workers/ingestion.worker')
  const { startSkillWorker } = await import('@/lib/agents/workers/skill.worker')
  const { startMemoryWorker } = await import('@/lib/agents/workers/memory.worker')
  startIngestionWorker()
  startSkillWorker()
  startMemoryWorker()
  console.log('[agents] BullMQ workers started')
}
```

- [ ] **Step 4: Add ioredis to serverExternalPackages in next.config.ts**

In `next.config.ts`, add to the `serverExternalPackages` array:
```typescript
serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty", "ioredis", "bullmq"]
```

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/queue.ts src/lib/agents/workers/ instrumentation.ts next.config.ts
git commit -m "agents: BullMQ queue setup and worker stubs (in-process, started from instrumentation)"
```

---

### Task 5: types/agents.ts

**Files:**
- Create: `src/types/agents.ts`

- [ ] **Step 1: Create the types file**

Create `src/types/agents.ts`:
```typescript
import type {
  Client,
  Agent,
  AgentConversation,
  AgentMessage,
  AgentMemory,
  AgentSkill,
  Skill,
  SkillRun,
  KnowledgeDocument,
  KnowledgeChunk,
  ApiKey,
  ContentOutput,
  AiProvider,
  DocSourceType,
  DocStatus,
  MessageRole,
  MemoryType,
  SkillType,
  RunStatus,
} from '@/generated/prisma'

export type {
  Client,
  Agent,
  AgentConversation,
  AgentMessage,
  AgentMemory,
  AgentSkill,
  Skill,
  SkillRun,
  KnowledgeDocument,
  KnowledgeChunk,
  ApiKey,
  ContentOutput,
  AiProvider,
  DocSourceType,
  DocStatus,
  MessageRole,
  MemoryType,
  SkillType,
  RunStatus,
}

export type ClientWithStats = Client & {
  _count: { agents: number; documents: number; conversations: number }
}

export type AgentWithSkills = Agent & {
  skills: (AgentSkill & { skill: Skill })[]
}

export type ConversationWithMessages = AgentConversation & {
  messages: AgentMessage[]
  agent: Agent
  client: Client
}

export type ApiKeyWithMasked = Omit<ApiKey, 'encryptedKey'> & {
  maskedKey: string
}

export type KnowledgeDocumentWithChunkCount = KnowledgeDocument & {
  _count: { chunks: number }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/types/agents.ts
git commit -m "agents: add agents module TypeScript types"
```

---

### Task 6: requireAdminOrManager helper + server action auth

**Files:**
- Create: `src/lib/agents/auth.ts`

- [ ] **Step 1: Create auth helper**

Create `src/lib/agents/auth.ts`:
```typescript
import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'

export type AuthorizedSession = {
  userId: string
  role: string
}

export async function requireAdminOrManager(): Promise<AuthorizedSession> {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const role = session.user.role as string
  if (role !== 'ADMIN' && role !== 'MANAGER') {
    // Throw instead of redirect so server actions return a proper error
    throw new Error('Forbidden: ADMIN or MANAGER role required')
  }
  return { userId: session.user.id as string, role }
}

export async function requireAdmin(): Promise<AuthorizedSession> {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const role = session.user.role as string
  if (role !== 'ADMIN') {
    throw new Error('Forbidden: ADMIN role required')
  }
  return { userId: session.user.id as string, role }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/agents/auth.ts
git commit -m "agents: add requireAdminOrManager auth helper for server actions"
```

---

### Task 7: Agent routes layout (role guard)

**Files:**
- Create: `src/app/(dashboard)/agents/layout.tsx`

- [ ] **Step 1: Create the layout with role guard**

Create `src/app/(dashboard)/agents/layout.tsx`:
```typescript
import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'

export default async function AgentsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  if (process.env.AGENTS_MODULE_ENABLED !== 'true') {
    redirect('/dashboard')
  }

  const session = await auth()
  if (!session?.user) redirect('/login')
  const role = session.user.role as string
  if (role !== 'ADMIN' && role !== 'MANAGER') {
    redirect('/dashboard')
  }

  return <>{children}</>
}
```

- [ ] **Step 2: Commit**

```bash
git add src/app/(dashboard)/agents/layout.tsx
git commit -m "agents: add route layout with role guard (ADMIN + MANAGER only)"
```

---

### Task 8: Client server actions

**Files:**
- Create: `src/actions/agents/clients.ts`

- [ ] **Step 1: Create clients.ts server actions**

Create `src/actions/agents/clients.ts`:
```typescript
'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import type { ClientWithStats } from '@/types/agents'

const clientSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().min(1).max(50).regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens'),
  slogan: z.string().max(200).optional(),
  websiteUrl: z.string().url().optional().or(z.literal('')),
  description: z.string().max(2000).optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal('')),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal('')),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal('')),
  fontPrimary: z.string().max(100).optional(),
  fontSecondary: z.string().max(100).optional(),
  toneOfVoice: z.string().max(2000).optional(),
  targetAudience: z.string().max(2000).optional(),
  forbiddenTopics: z.array(z.string()).optional(),
  logoUrl: z.string().url().optional().or(z.literal('')),
})

export async function getClients(): Promise<ClientWithStats[]> {
  await requireAdminOrManager()
  return prisma.client.findMany({
    include: { _count: { select: { agents: true, documents: true, conversations: true } } },
    orderBy: { createdAt: 'desc' },
  })
}

export async function getClient(id: string) {
  await requireAdminOrManager()
  return prisma.client.findUnique({
    where: { id },
    include: {
      agents: { orderBy: { createdAt: 'asc' } },
      _count: { select: { documents: true, conversations: true } },
    },
  })
}

export async function createClient(data: z.infer<typeof clientSchema>) {
  const { userId } = await requireAdminOrManager()
  const parsed = clientSchema.parse(data)

  const existing = await prisma.client.findUnique({ where: { slug: parsed.slug } })
  if (existing) return { error: 'A client with this slug already exists' }

  const client = await prisma.client.create({
    data: {
      ...parsed,
      websiteUrl: parsed.websiteUrl || null,
      logoUrl: parsed.logoUrl || null,
      primaryColor: parsed.primaryColor || null,
      secondaryColor: parsed.secondaryColor || null,
      accentColor: parsed.accentColor || null,
      forbiddenTopics: parsed.forbiddenTopics ?? [],
      createdById: userId,
    },
  })

  revalidatePath('/agents')
  return { client }
}

export async function updateClient(id: string, data: Partial<z.infer<typeof clientSchema>>) {
  await requireAdminOrManager()
  const parsed = clientSchema.partial().parse(data)

  if (parsed.slug) {
    const existing = await prisma.client.findFirst({ where: { slug: parsed.slug, NOT: { id } } })
    if (existing) return { error: 'A client with this slug already exists' }
  }

  const client = await prisma.client.update({
    where: { id },
    data: parsed,
  })

  revalidatePath('/agents')
  revalidatePath(`/agents/clients/${id}`)
  return { client }
}

export async function deleteClient(id: string) {
  const { role } = await requireAdminOrManager()
  if (role !== 'ADMIN') return { error: 'Only ADMINs can delete clients' }

  await prisma.client.delete({ where: { id } })
  revalidatePath('/agents')
  return { success: true }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/actions/agents/clients.ts
git commit -m "agents: add Client CRUD server actions with auth guards"
```

---

### Task 9: AI provider API key server actions

**Files:**
- Create: `src/actions/agents/api-keys.ts`

- [ ] **Step 1: Create api-keys.ts server actions**

Create `src/actions/agents/api-keys.ts`:
```typescript
'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/agents/auth'
import { encryptKey, decryptKey, maskKey } from '@/lib/agents/security/crypto'
import type { AiProvider } from '@/types/agents'
import type { ApiKeyWithMasked } from '@/types/agents'

const createKeySchema = z.object({
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  keyName: z.string().min(1).max(100),
  key: z.string().min(10),
  isDefault: z.boolean().default(false),
})

export async function getApiKeys(): Promise<ApiKeyWithMasked[]> {
  await requireAdmin()
  const keys = await prisma.apiKey.findMany({ orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }] })
  return keys.map((k) => ({
    ...k,
    encryptedKey: '',
    maskedKey: maskKey(decryptKey(k.encryptedKey)),
  }))
}

export async function createApiKey(data: z.infer<typeof createKeySchema>) {
  await requireAdmin()
  const { key, ...rest } = createKeySchema.parse(data)

  if (rest.isDefault) {
    await prisma.apiKey.updateMany({
      where: { provider: rest.provider as AiProvider },
      data: { isDefault: false },
    })
  }

  const record = await prisma.apiKey.create({
    data: {
      ...rest,
      provider: rest.provider as AiProvider,
      encryptedKey: encryptKey(key),
      createdById: (await requireAdmin()).userId,
    },
  })

  revalidatePath('/agents/settings/api-keys')
  return { id: record.id }
}

export async function deleteApiKey(id: string) {
  await requireAdmin()
  await prisma.apiKey.delete({ where: { id } })
  revalidatePath('/agents/settings/api-keys')
  return { success: true }
}

export async function setDefaultApiKey(id: string) {
  await requireAdmin()
  const key = await prisma.apiKey.findUniqueOrThrow({ where: { id } })
  await prisma.apiKey.updateMany({
    where: { provider: key.provider },
    data: { isDefault: false },
  })
  await prisma.apiKey.update({ where: { id }, data: { isDefault: true } })
  revalidatePath('/agents/settings/api-keys')
  return { success: true }
}

export async function getDecryptedApiKey(provider: AiProvider): Promise<string | null> {
  // Called internally by agent runtime — not exposed as a public action
  const key = await prisma.apiKey.findFirst({
    where: { provider, isDefault: true },
  })
  if (!key) return null
  return decryptKey(key.encryptedKey)
}
```

- [ ] **Step 2: Commit**

```bash
git add src/actions/agents/api-keys.ts
git commit -m "agents: add AI provider API key server actions (encrypted storage)"
```

---

### Task 10: ClientCard and ClientForm components

**Files:**
- Create: `src/components/agents/ClientCard.tsx`
- Create: `src/components/agents/ClientForm.tsx`

- [ ] **Step 1: Create ClientCard.tsx**

Create `src/components/agents/ClientCard.tsx`:
```typescript
'use client'

import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { ClientWithStats } from '@/types/agents'

interface Props {
  client: ClientWithStats
}

export function ClientCard({ client }: Props) {
  return (
    <Link href={`/agents/clients/${client.id}`}>
      <Card className="hover:shadow-md transition-shadow cursor-pointer">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            {client.primaryColor && (
              <div
                className="w-4 h-4 rounded-full border"
                style={{ backgroundColor: client.primaryColor }}
              />
            )}
            <CardTitle className="text-base">{client.name}</CardTitle>
          </div>
          {client.slogan && (
            <p className="text-sm text-muted-foreground">{client.slogan}</p>
          )}
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">{client._count.agents} agents</Badge>
            <Badge variant="secondary">{client._count.documents} docs</Badge>
            <Badge variant="secondary">{client._count.conversations} convos</Badge>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}
```

- [ ] **Step 2: Create ClientForm.tsx**

Create `src/components/agents/ClientForm.tsx`:
```typescript
'use client'

import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createClient, updateClient } from '@/actions/agents/clients'
import type { Client } from '@/types/agents'

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  slug: z
    .string()
    .min(1, 'Slug is required')
    .regex(/^[a-z0-9-]+$/, 'Lowercase letters, numbers, and hyphens only'),
  slogan: z.string().optional(),
  websiteUrl: z.string().optional(),
  description: z.string().optional(),
  primaryColor: z.string().optional(),
  toneOfVoice: z.string().optional(),
  targetAudience: z.string().optional(),
})

type FormData = z.infer<typeof schema>

interface Props {
  client?: Client
}

export function ClientForm({ client }: Props) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: client
      ? {
          name: client.name,
          slug: client.slug,
          slogan: client.slogan ?? '',
          websiteUrl: client.websiteUrl ?? '',
          description: client.description ?? '',
          primaryColor: client.primaryColor ?? '',
          toneOfVoice: client.toneOfVoice ?? '',
          targetAudience: client.targetAudience ?? '',
        }
      : {},
  })

  const onSubmit = async (data: FormData) => {
    const result = client
      ? await updateClient(client.id, data)
      : await createClient(data)

    if ('error' in result) {
      toast.error(result.error)
      return
    }

    toast.success(client ? 'Client updated' : 'Client created')
    router.push(client ? `/agents/clients/${client.id}` : '/agents')
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 max-w-2xl">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="name">Name *</Label>
          <Input id="name" {...register('name')} />
          {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="slug">Slug *</Label>
          <Input id="slug" {...register('slug')} placeholder="my-client" />
          {errors.slug && <p className="text-xs text-destructive">{errors.slug.message}</p>}
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="slogan">Slogan</Label>
        <Input id="slogan" {...register('slogan')} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="websiteUrl">Website URL</Label>
        <Input id="websiteUrl" type="url" {...register('websiteUrl')} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="description">Description</Label>
        <Textarea id="description" {...register('description')} rows={3} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="primaryColor">Primary Color</Label>
        <div className="flex gap-2 items-center">
          <Input id="primaryColor" {...register('primaryColor')} placeholder="#000000" className="w-32" />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="toneOfVoice">Tone of Voice</Label>
        <Textarea id="toneOfVoice" {...register('toneOfVoice')} rows={3}
          placeholder="Describe the brand's communication style..." />
      </div>

      <div className="space-y-1">
        <Label htmlFor="targetAudience">Target Audience</Label>
        <Textarea id="targetAudience" {...register('targetAudience')} rows={3}
          placeholder="Who is this brand trying to reach?" />
      </div>

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Saving...' : client ? 'Update Client' : 'Create Client'}
      </Button>
    </form>
  )
}
```

- [ ] **Step 3: Commit**

```bash
git add src/components/agents/ClientCard.tsx src/components/agents/ClientForm.tsx
git commit -m "agents: add ClientCard and ClientForm components"
```

---

### Task 11: Agents home page + Client detail pages

**Files:**
- Create: `src/app/(dashboard)/agents/page.tsx`
- Create: `src/app/(dashboard)/agents/clients/new/page.tsx`
- Create: `src/app/(dashboard)/agents/clients/[clientId]/page.tsx`
- Create: `src/app/(dashboard)/agents/clients/[clientId]/settings/page.tsx`

- [ ] **Step 1: Create agents home page**

Create `src/app/(dashboard)/agents/page.tsx`:
```typescript
import { getClients } from '@/actions/agents/clients'
import { ClientCard } from '@/components/agents/ClientCard'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Plus } from 'lucide-react'

export default async function AgentsPage() {
  const clients = await getClients()

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Agents</h1>
          <p className="text-muted-foreground">Manage AI agents for your clients</p>
        </div>
        <Button asChild>
          <Link href="/agents/clients/new">
            <Plus className="w-4 h-4 mr-2" />
            New Client
          </Link>
        </Button>
      </div>

      {clients.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <p className="text-lg">No clients yet</p>
          <p className="text-sm">Create your first client to get started</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {clients.map((client) => (
            <ClientCard key={client.id} client={client} />
          ))}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 2: Create new client page**

Create `src/app/(dashboard)/agents/clients/new/page.tsx`:
```typescript
import { ClientForm } from '@/components/agents/ClientForm'

export default function NewClientPage() {
  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">New Client</h1>
      <ClientForm />
    </div>
  )
}
```

- [ ] **Step 3: Create client overview page**

Create `src/app/(dashboard)/agents/clients/[clientId]/page.tsx`:
```typescript
import { getClient } from '@/actions/agents/clients'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Settings, Bot, BookOpen, MessageSquare } from 'lucide-react'

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const client = await getClient(clientId)
  if (!client) notFound()

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{client.name}</h1>
          {client.slogan && <p className="text-muted-foreground">{client.slogan}</p>}
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/agents/clients/${clientId}/settings`}>
            <Settings className="w-4 h-4 mr-2" />
            Settings
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: Bot, label: 'Agents', count: client.agents.length, href: `/agents/clients/${clientId}/agents/new` },
          { icon: BookOpen, label: 'KB Docs', count: client._count.documents, href: `/agents/clients/${clientId}/knowledge` },
          { icon: MessageSquare, label: 'Conversations', count: client._count.conversations, href: `/agents/clients/${clientId}/conversations` },
        ].map(({ icon: Icon, label, count, href }) => (
          <Link key={label} href={href}>
            <Card className="hover:shadow-md transition-shadow cursor-pointer">
              <CardHeader className="pb-1">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Icon className="w-4 h-4" /> {label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{count}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <div>
        <h2 className="text-lg font-semibold mb-3">Agents</h2>
        {client.agents.length === 0 ? (
          <div className="text-center py-10 border rounded-lg text-muted-foreground">
            <p>No agents yet for this client</p>
            <Button asChild className="mt-3" size="sm">
              <Link href={`/agents/clients/${clientId}/agents/new`}>Create first agent</Link>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {client.agents.map((agent) => (
              <Link key={agent.id} href={`/agents/clients/${clientId}/agents/${agent.id}`}>
                <Card className="hover:shadow-md transition-shadow cursor-pointer">
                  <CardHeader className="pb-1">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <span>{agent.avatarEmoji}</span> {agent.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">{agent.role}</p>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Create client settings page**

Create `src/app/(dashboard)/agents/clients/[clientId]/settings/page.tsx`:
```typescript
import { getClient } from '@/actions/agents/clients'
import { ClientForm } from '@/components/agents/ClientForm'
import { notFound } from 'next/navigation'

export default async function ClientSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const client = await getClient(clientId)
  if (!client) notFound()

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Client Settings — {client.name}</h1>
      <ClientForm client={client} />
    </div>
  )
}
```

- [ ] **Step 5: Commit**

```bash
git add src/app/(dashboard)/agents/
git commit -m "agents: add client list, create, detail, and settings pages"
```

---

### Task 12: Placeholder pages for remaining routes

**Files:**
- All remaining placeholder pages

- [ ] **Step 1: Create placeholder pages**

Create the following files, each with the same simple placeholder:

`src/app/(dashboard)/agents/clients/[clientId]/knowledge/page.tsx`:
```typescript
export default async function KnowledgePage({ params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await params
  return <div className="p-6"><h1 className="text-2xl font-bold">Knowledge Base</h1><p className="text-muted-foreground mt-2">Coming in Phase 2 — clientId: {clientId}</p></div>
}
```

`src/app/(dashboard)/agents/clients/[clientId]/agents/new/page.tsx`:
```typescript
export default function NewAgentPage() {
  return <div className="p-6"><h1 className="text-2xl font-bold">New Agent</h1><p className="text-muted-foreground mt-2">Coming in Phase 3</p></div>
}
```

`src/app/(dashboard)/agents/clients/[clientId]/agents/[agentId]/page.tsx`:
```typescript
export default async function AgentDetailPage({ params }: { params: Promise<{ clientId: string; agentId: string }> }) {
  const { agentId } = await params
  return <div className="p-6"><h1 className="text-2xl font-bold">Agent Chat</h1><p className="text-muted-foreground mt-2">Coming in Phase 3 — agentId: {agentId}</p></div>
}
```

`src/app/(dashboard)/agents/clients/[clientId]/conversations/page.tsx`:
```typescript
export default async function ConversationsPage({ params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await params
  return <div className="p-6"><h1 className="text-2xl font-bold">Conversations</h1><p className="text-muted-foreground mt-2">Coming in Phase 3 — clientId: {clientId}</p></div>
}
```

`src/app/(dashboard)/agents/skills/page.tsx`:
```typescript
export default function SkillsPage() {
  return <div className="p-6"><h1 className="text-2xl font-bold">Skills Library</h1><p className="text-muted-foreground mt-2">Coming in Phase 5</p></div>
}
```

`src/app/(dashboard)/agents/tasks/page.tsx`:
```typescript
export default function TasksPage() {
  return <div className="p-6"><h1 className="text-2xl font-bold">Task Queue</h1><p className="text-muted-foreground mt-2">Coming in Phase 7</p></div>
}
```

`src/app/(dashboard)/agents/settings/models/page.tsx`:
```typescript
export default function ModelsPage() {
  return <div className="p-6"><h1 className="text-2xl font-bold">Models</h1><p className="text-muted-foreground mt-2">Coming in Phase 6</p></div>
}
```

- [ ] **Step 2: Commit**

```bash
git add src/app/(dashboard)/agents/
git commit -m "agents: add placeholder pages for all Phase 2-7 routes"
```

---

### Task 13: API key management UI

**Files:**
- Create: `src/components/agents/ApiKeyForm.tsx`
- Create: `src/app/(dashboard)/agents/settings/api-keys/page.tsx`

- [ ] **Step 1: Create ApiKeyForm.tsx**

Create `src/components/agents/ApiKeyForm.tsx`:
```typescript
'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { createApiKey } from '@/actions/agents/api-keys'

export function ApiKeyForm({ onSuccess }: { onSuccess?: () => void }) {
  const router = useRouter()
  const [provider, setProvider] = useState<'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'>('ANTHROPIC')
  const [keyName, setKeyName] = useState('')
  const [key, setKey] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const result = await createApiKey({ provider, keyName, key, isDefault })
      if ('error' in result) {
        toast.error(result.error as string)
        return
      }
      toast.success('API key saved')
      setKeyName('')
      setKey('')
      setIsDefault(false)
      router.refresh()
      onSuccess?.()
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1">
        <Label>Provider</Label>
        <Select value={provider} onValueChange={(v) => setProvider(v as typeof provider)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ANTHROPIC">Anthropic</SelectItem>
            <SelectItem value="OPENAI">OpenAI</SelectItem>
            <SelectItem value="OPENROUTER">OpenRouter</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label>Key Label</Label>
        <Input value={keyName} onChange={(e) => setKeyName(e.target.value)}
          placeholder="e.g. Production Key" required />
      </div>

      <div className="space-y-1">
        <Label>API Key</Label>
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-..." required />
        <p className="text-xs text-muted-foreground">Key is encrypted before storage and cannot be read back.</p>
      </div>

      <div className="flex items-center gap-2">
        <Checkbox id="isDefault" checked={isDefault} onCheckedChange={(v) => setIsDefault(Boolean(v))} />
        <Label htmlFor="isDefault">Set as default for this provider</Label>
      </div>

      <Button type="submit" disabled={loading}>
        {loading ? 'Saving...' : 'Save Key'}
      </Button>
    </form>
  )
}
```

- [ ] **Step 2: Create API keys settings page**

Create `src/app/(dashboard)/agents/settings/api-keys/page.tsx`:
```typescript
import { getApiKeys } from '@/actions/agents/api-keys'
import { ApiKeyForm } from '@/components/agents/ApiKeyForm'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DeleteApiKeyButton } from '@/components/agents/DeleteApiKeyButton'

export default async function ApiKeysPage() {
  const keys = await getApiKeys()

  const byProvider = {
    ANTHROPIC: keys.filter((k) => k.provider === 'ANTHROPIC'),
    OPENAI: keys.filter((k) => k.provider === 'OPENAI'),
    OPENROUTER: keys.filter((k) => k.provider === 'OPENROUTER'),
  }

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold">AI Provider API Keys</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Keys are encrypted with AES-256-GCM and cannot be read back after saving.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Add New Key</CardTitle></CardHeader>
        <CardContent><ApiKeyForm /></CardContent>
      </Card>

      {(['ANTHROPIC', 'OPENAI', 'OPENROUTER'] as const).map((provider) => (
        <div key={provider}>
          <h2 className="text-lg font-semibold mb-2">{provider}</h2>
          {byProvider[provider].length === 0 ? (
            <p className="text-sm text-muted-foreground">No keys configured</p>
          ) : (
            <div className="space-y-2">
              {byProvider[provider].map((key) => (
                <div key={key.id} className="flex items-center justify-between p-3 border rounded-lg">
                  <div>
                    <span className="font-medium text-sm">{key.keyName}</span>
                    <span className="ml-2 text-xs text-muted-foreground font-mono">{key.maskedKey}</span>
                    {key.isDefault && <Badge className="ml-2" variant="secondary">default</Badge>}
                  </div>
                  <DeleteApiKeyButton id={key.id} />
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
```

- [ ] **Step 3: Create DeleteApiKeyButton component**

Create `src/components/agents/DeleteApiKeyButton.tsx`:
```typescript
'use client'

import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Trash2 } from 'lucide-react'
import { deleteApiKey } from '@/actions/agents/api-keys'

export function DeleteApiKeyButton({ id }: { id: string }) {
  const router = useRouter()

  const handleDelete = async () => {
    if (!confirm('Delete this API key? This cannot be undone.')) return
    const result = await deleteApiKey(id)
    if ('error' in result) {
      toast.error(result.error as string)
      return
    }
    toast.success('Key deleted')
    router.refresh()
  }

  return (
    <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive">
      <Trash2 className="w-4 h-4" />
    </Button>
  )
}
```

- [ ] **Step 4: Commit**

```bash
git add src/components/agents/ src/app/(dashboard)/agents/settings/
git commit -m "agents: add API key management UI (write-only, encrypted storage)"
```

---

### Task 14: Add Agents entry to sidebar

**Files:**
- Modify: `src/components/shared/sidebar.tsx`

- [ ] **Step 1: Add Agents nav item**

In `src/components/shared/sidebar.tsx`, in the `navItems` array, add the Agents entry after Templates (and before the spread, keeping the pattern):

```typescript
import { Bot } from 'lucide-react' // add to imports

// In the navItems array, after the Templates entry:
...(process.env.NEXT_PUBLIC_AGENTS_ENABLED === 'true' &&
  (userRole === 'ADMIN' || userRole === 'MANAGER')
  ? [{ title: 'Agents', href: '/agents', icon: Bot }]
  : []),
```

Also add `NEXT_PUBLIC_AGENTS_ENABLED` to `.env.example` (public var needed for client component):
```env
NEXT_PUBLIC_AGENTS_ENABLED=false
```

- [ ] **Step 2: Commit**

```bash
git add src/components/shared/sidebar.tsx .env.example
git commit -m "agents: add Agents sidebar entry (ADMIN + MANAGER, feature-flagged)"
```

---

### Task 15: Build verification

- [ ] **Step 1: Run type check and build**

```bash
npm run build
```

Expected: build succeeds with no TypeScript errors.

- [ ] **Step 2: Run tests**

```bash
npm test
```

Expected: crypto tests pass (3/3).

- [ ] **Step 3: Smoke test the running app**

```bash
npm run dev
```

- Navigate to `/dashboard` as ADMIN — verify Agents link appears in sidebar (if `NEXT_PUBLIC_AGENTS_ENABLED=true`)
- Navigate to `/agents` — verify the empty client list renders
- Navigate to `/agents/clients/new` — verify the form renders
- Sign in as MEMBER — verify Agents link does NOT appear, `/agents` redirects to dashboard
- Navigate to `/agents/settings/api-keys` — verify the key management page renders

- [ ] **Step 4: Final commit**

```bash
git add .
git commit -m "agents: Phase 1 foundation complete — schema, auth, client CRUD, API key management, sidebar"
```

---

## Environment Variables Summary (Phase 1)

Add to `.env.local` for development:

```env
# Feature flags
AGENTS_MODULE_ENABLED=true
NEXT_PUBLIC_AGENTS_ENABLED=true
AGENTS_VIDEO_INGESTION_ENABLED=false

# Redis (start with docker-compose up redis)
REDIS_URL=redis://localhost:6379

# Encryption (generate with: openssl rand -hex 32)
AGENT_ENCRYPTION_KEY=<your-32-byte-hex-string>

# Voyage AI (needed for Phase 2)
VOYAGE_API_KEY=

# OpenAI (needed for Phase 2+ fallback embedding and Phase 6)
OPENAI_API_KEY=
```

---

## Phase 2-9 Overview (Detailed plans written at each phase boundary)

These phases each get a dedicated planning session before implementation begins. High-level scope only:

**Phase 2 — Knowledge Base Ingestion**
Files to add: `src/lib/agents/ingestion/` (pdf, docx, xlsx, url, chunker, pipeline), `src/lib/agents/embeddings/` (voyage, openai), `src/actions/agents/knowledge.ts`, upload UI components, SSE status route.

**Phase 3 — Agent + Chat + RAG**
Files to add: `src/lib/agents/providers/` (anthropic, openai, openrouter, index), `src/lib/agents/retrieval/` (rag, rerank), `src/lib/agents/prompt-builder.ts`, `src/lib/agents/agent-loop.ts`, `src/lib/agents/cost-calculator.ts`, `src/lib/agents/token-budget.ts`, chat SSE route, AgentChat component.

**Phase 4 — Memory + Compression**
Files to add: `src/lib/agents/memory/` (extractor, injector), memory extraction BullMQ jobs, MemoryList component, conversation summary jobs.

**Phase 5 — No-Code Skills**
Files to add: `src/lib/agents/skills/` (registry, executor, builtin/*), `src/lib/agents/security/sandbox.ts` (SSRF guard), SkillBuilder component, per-agent skill attachment UI.

**Phase 6 — Multi-Provider**
OpenAI and OpenRouter provider implementations, model selector UI, cost calculator updates.

**Phase 7 — Task Queue Monitor**
TaskQueueTable, TaskQueueLiveRow, SSE route for BullMQ events, cancel/retry actions.

**Phase 8 — Video Ingestion**
ffmpeg-static integration, Whisper API, video upload flow, optional keyframe vision extraction.

**Phase 9 — Polish**
Per-client dashboard, content library, error boundaries, audit log.
