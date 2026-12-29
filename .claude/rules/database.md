---
paths:
  - "prisma/**"
---

# Database models (summary)

- **User** - id, email, name, password, role (ADMIN / MANAGER / MEMBER / CLIENT)
- **Project** - id, name, description, ownerId, googleDriveFolderId, **`magnetClientId` (nullable Int — FK-by-value into the external magnet DB's `clients.id`, used by Analytics)**
- **Subproject** - name, projectId, position, **`showOnReport`** (bool): shown to the client on their report. See `.claude/rules/agency-tasks.md`.
- **Column** - id, name, position, color, projectId
- **Task** - id, title, description, position, priority, dueDate, columnId, assigneeId
- **Dashboard Pulse** (`src/lib/dashboard/pulse.ts`): aggregate SQL scoped by `Project.agencyId`; day/week/month trend buckets are UTC (weeks start Monday), zero-filled in JS.
- **Subtask** - id, title, completed, position, taskId
- **Comment** - id, content, taskId, authorId
- **Notification** - id, type, title, message, isRead, taskId, userId, dueDate (OVERDUE rows: one per user, task and due date; created by the scheduled overdue job, never by the check route)
- **Reminder** - id, taskId, userId, type, triggerAt, status
- **UserNotificationPreference** - enableInApp, enableBrowserPush, enableEmail, emailFrequency, unsubscribeToken
- **EmailQueue** - id, userId, type, subject, taskId, projectId, status, metadata
- **Attachment** - id, filename, originalName, mimeType, size, url, driveFileId, storageType, taskId, uploadedById
- **WhatsappConnection** - singleton row (id="default"), status (DISCONNECTED/QR_PENDING/CONNECTED), phoneNumber
- **WhatsappGroup** - waGroupId (unique), name, projectId (unique), defaultSubprojectId — links a WA group to a project
- **WhatsappMessage** - waMessageId (dedup key), groupId, senderName, senderPhone, content, isTaskCreated, taskId, timestamp

- **AgencyGoogleLogin** - an agency's one reporting Google login (agencyId + accountEmail unique, scopes, secretsEnc, status CONNECTED/BROKEN); reached by `pickLogin` as kind AGENCY (`AGENCY_LOGIN:<id>`). PLATFORM_ONLY.
- **ClientReportLink** - shared client report link: clientAccountId, agencyId, `tokenHash` (sha256 of the token; the token itself is never stored), expiresAt, revokedAt. PLATFORM_ONLY.
- **ClientReportNote** - agency note on a client's monthly report: clientAccountId, month (YYYY-MM), body, authorId. TENANT.
- **ClientWorkItem** - work an agency adds by hand to a client's "This month" page: clientAccountId, doneOn (date), title (≤200), url (http/https only), authorId. TENANT.
- **AiVisibilityRun** - one AI visibility check of a client: clientAccountId (cascade), trigger SCHEDULED/MANUAL, status RUNNING/DONE/FAILED, answers, found, score (0..1), `results` (v1 JSON: questions × engines), costUsd, error, createdById. TENANT. See `.claude/rules/analytics.md`.
- **ClientPlan** - the "Coming up" text on the client's report (one per client, ≤2000): clientAccountId unique, body, updatedById. TENANT.
- **ClientGoals** - the client's goal, strategy and 4-step roadmap (`goal` <=200, `strategy`/`roadmap90`/`roadmap3to6`/`roadmap7to9`/`roadmap12` <=4000, `startedOn` date; default the day the client was added): clientAccountId unique, updatedById. TENANT. Shown on the report's Overview and Work and goals views.
- **ClientWorkHidden** - an automatic work item the agency hides from the client: clientAccountId, kind (`WorkKind`: BLOG_POST SOCIAL_POST GBP_POST REVIEW_REPLY SEO_FIX PHOTO TASK; TASK = an agency-board task, `refId` the task id), refId, hiddenById; unique per (client, kind, refId). TENANT.
- **WebsiteBuild / WebsiteMessage / WebsiteFile** - our team's website builds (the Websites page): one build per client job (`slug` is the client's folder in the builder), its chat messages and stored files. Platform-only, not for portal code; retention rule `WebsiteBuild.idle` (2 years).

**AI Agents Module models:**
- **Client** - tenant for the agents module (name, slug, slogan, websiteUrl, primaryColor, contactEmail, ccEmails, preferredChannel, etc.)
- **Agent** - name, role, systemPrompt, provider, model, temperature, maxTokens, enableMemory/Rag/ToolUse, isBuiltIn. `clientId` is **nullable**: per-client agents have it set; **global agents** (`clientId = null`) live at `/agents/global` and surface in every project's AI tab. The auto-created per-client built-in is the Client Assistant; the auto-created global built-in is the Client Update Composer.
- **AgentConversation** - clientId + agentId, title, summary, **`origin` (UsageOrigin: AGENTS_TAB | PROJECT_TAB)**, **`projectId` (nullable, set when origin=PROJECT_TAB)**. Strict isolation: PM-tab queries filter by `origin=PROJECT_TAB AND projectId=current` so admin training conversations never leak into the project chat surface. Capped at 5 newest per (project, agent) for PM-origin rows — older auto-prune on creation.
- **AgentMessage** - conversationId, role, content, toolCalls/toolResults, inputTokens/outputTokens/cachedTokens, costCents, modelUsed, `origin` (UsageOrigin)
- **AgentMemory** - per-client memory (PREFERENCE / CORRECTION / FACT / STYLE_RULE / FORBIDDEN), content, confidence, active flag — auto-extracted after AGENTS_TAB conversations only (PROJECT_TAB conversations skip memory writes), injected into every agent prompt for that client
- **KnowledgeDocument** - per-client doc (URL/PDF/DOCX/XLSX/TXT/VIDEO/AUDIO/IMAGE/PASTED), status (QUEUED/PROCESSING/READY/FAILED), **`processingStage` (DocProcessingStage: EXTRACTING/CHUNKING/EMBEDDING/STORING)**, **`chunksEmbedded` (Int? — granular embed-loop progress)**, processedAt. The DocumentList UI polls every 2.5s while non-terminal and shows e.g. *"Embedding 32/420"*.
- **KnowledgeChunk** - documentId, chunkIndex, content, embedding (`vector(1024)`), tokenCount, contentHash
- **AgentSkill / Skill / SkillRun** - no-code skills with sandboxed execution + run history. Four skillTypes: `PROMPT_ONLY` (one LLM call), `HTTP` (one outbound REST call with SSRF guard), `CHAIN` (sequence of sub-skills with input bindings), and `CLAUDE_CODE` (runs a real Claude Code skill on an external sidecar — see "Claude Code skill sidecar" below; carries `claudeCodeSkillName`). Skills carry `inputSchema` (typed fields incl. `string`/`number`/`boolean`/`url`/`file`), optional `sampleInput` for the in-builder Test Run panel, and optional `chainSteps` for `CHAIN` type. URL/file inputs are pre-extracted to text by the executor before template fill (uses the KB extractors: pdf-parse, mammoth, xlsx, ffmpeg + Whisper). Built-in seed skills include `client-update-generic`, `local_page_seo_audit`, `review_responder` — auto-created on first `/agents/skills` load.
- **ScheduledSkill** - cron-driven skill execution: `cronExpr`, `input` (saved sample), `enabled`, `lastRunAt/lastRunOk/lastRunError`, `nextRunAt`. Per-minute tick worker registered in `src/lib/scheduler.ts` claims due rows (capped at 50/tick), runs them via `executeSkill({ forceSystemDefault: true })` so unattended runs always use the admin-set System Default LLM, then advances `nextRunAt` via `cron-parser`.
- **ContentOutput** - artifacts produced by agents (writeups, social posts, etc.). Used as voice references via the `getVoiceExamples` agent tool. Save-to-Library button exists on every assistant message; admins can also paste past content via the Add Content form on `/agents/clients/[id]/content`.
- **AgentAccessKey / ApiKey** - encrypted API keys (AES-256-GCM) for external providers
- **ClientProjectLink** - one project per client, shared by all agents in that client (so the agents can read/write tasks)
- **Agent data cap** - `Agency.agentMonthlyDataCapUsd` (null = `SystemSettings.agentDefaultMonthlyDataCapUsd`, default 20), `AgentUsage.dataSpendUsd` (keyword/SERP dollars reserved or spent per UTC month; reserved atomically in `src/lib/agency-agents/data-spend.ts`; house agency uncapped but recorded). Team-only figures.
