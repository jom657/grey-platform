// Retention rules (scalability design §3.5). Code-defined, run nightly by run.ts.
//
// Every model in prisma/schema.prisma is either governed by a rule below, goes with
// its parent through an FK cascade (CASCADES_WITH), or has a KEPT_FOR_GOOD reason.
// A test (rules.test.ts) fails when a new model has none of these, so adding a table
// forces the retention decision.
//
// SQL in this file is static (never built from input). `extraWhere` may use `$1`, the
// cutoff timestamp, and refers to columns of the rule's own table unqualified.

export type RetentionRule = {
  /** Unique key; the result of runRetention is keyed by it. */
  name: string;
  /** Prisma model (= table) name. */
  table: string;
  action: "delete" | "null";
  /** `null` action: column -> SQL value it is reset to (NULL, or an empty JSON value for NOT NULL columns). */
  columns?: Record<string, string>;
  olderThan: { column: string; days: number };
  extraWhere?: string;
  batch: 5000;
};

const BATCH = 5000 as const;

/** OVERDUE notices stay while their task is open (Task.completedAt IS NULL, A3). */
const KEEP_OPEN_OVERDUE = `NOT ("Notification"."type" = 'OVERDUE' AND "Notification"."taskId" IS NOT NULL AND EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = "Notification"."taskId" AND t."completedAt" IS NULL))`;

export const RETENTION_RULES: RetentionRule[] = [
  { name: "GhlWebhookEvent.payload", table: "GhlWebhookEvent", action: "null", columns: { payload: "'{}'::jsonb" }, olderThan: { column: "processedAt", days: 30 }, batch: BATCH },
  { name: "GhlWebhookEvent", table: "GhlWebhookEvent", action: "delete", olderThan: { column: "processedAt", days: 90 }, batch: BATCH },
  { name: "EmailQueue", table: "EmailQueue", action: "delete", olderThan: { column: "createdAt", days: 90 }, extraWhere: `"status" IN ('SENT', 'FAILED')`, batch: BATCH },
  { name: "EmailVerificationCode", table: "EmailVerificationCode", action: "delete", olderThan: { column: "expiresAt", days: 1 }, batch: BATCH },
  { name: "PasswordResetToken", table: "PasswordResetToken", action: "delete", olderThan: { column: "expiresAt", days: 1 }, batch: BATCH },
  { name: "Notification.read", table: "Notification", action: "delete", olderThan: { column: "createdAt", days: 90 }, extraWhere: `"isRead" = true AND ${KEEP_OPEN_OVERDUE}`, batch: BATCH },
  { name: "Notification.unread", table: "Notification", action: "delete", olderThan: { column: "createdAt", days: 365 }, extraWhere: `"isRead" = false AND ${KEEP_OPEN_OVERDUE}`, batch: BATCH },
  { name: "MuseAuditLog.responseBody", table: "MuseAuditLog", action: "null", columns: { responseBody: "NULL" }, olderThan: { column: "createdAt", days: 30 }, batch: BATCH },
  { name: "MuseAuditLog", table: "MuseAuditLog", action: "delete", olderThan: { column: "createdAt", days: 180 }, batch: BATCH },
  // Agency Run now log: only the last 24 h matters for the limit.
  { name: "PortalRunNow", table: "PortalRunNow", action: "delete", olderThan: { column: "ranAt", days: 7 }, batch: BATCH },
  // Agent MCP tool-call log: platform-only, no FK, so it needs its own age limit.
  { name: "AgentToolCall", table: "AgentToolCall", action: "delete", olderThan: { column: "createdAt", days: 180 }, batch: BATCH },
  { name: "TeamToolCall", table: "TeamToolCall", action: "delete", olderThan: { column: "createdAt", days: 180 }, batch: BATCH },
  // AI usage log: platform-only, no FK, kept 400 days.
  { name: "AiUsageEvent", table: "AiUsageEvent", action: "delete", olderThan: { column: "createdAt", days: 400 }, batch: BATCH },
  // Decided agent proposals; pending ones stay until decided or their client is deleted.
  { name: "AgentProposal.decided", table: "AgentProposal", action: "delete", olderThan: { column: "createdAt", days: 365 }, extraWhere: `"status" NOT IN ('PENDING', 'RUNNING', 'FAILED')`, batch: BATCH },
  // Messages go with the conversation (AgentMessage.conversationId ON DELETE CASCADE).
  // Idle = no update to the conversation and no message in 2 years.
  {
    name: "AgentConversation.idle",
    table: "AgentConversation",
    action: "delete",
    olderThan: { column: "updatedAt", days: 730 },
    extraWhere: `"origin" = 'AGENTS_TAB' AND NOT EXISTS (SELECT 1 FROM "AgentMessage" m WHERE m."conversationId" = "AgentConversation"."id" AND m."createdAt" >= $1)`,
    batch: BATCH,
  },
  // Agency agent chats: messages and stored files go with the chat (AgentChatMessage.chatId and
  // AgentFile.chatId ON DELETE CASCADE). Idle = no update to the chat and no message in 2 years.
  // Deliverables and proposals keep their own rows (chatId is a plain string, no FK).
  {
    name: "AgentChat.idle",
    table: "AgentChat",
    action: "delete",
    olderThan: { column: "updatedAt", days: 730 },
    extraWhere: `NOT EXISTS (SELECT 1 FROM "AgentChatMessage" m WHERE m."chatId" = "AgentChat"."id" AND m."createdAt" >= $1)`,
    batch: BATCH,
  },
  // Website builds: messages and stored files go with the build (WebsiteMessage.buildId and
  // WebsiteFile.buildId ON DELETE CASCADE). Idle = no update to the build and no message in 2 years.
  {
    name: "WebsiteBuild.idle",
    table: "WebsiteBuild",
    action: "delete",
    olderThan: { column: "updatedAt", days: 730 },
    extraWhere: `NOT EXISTS (SELECT 1 FROM "WebsiteMessage" m WHERE m."buildId" = "WebsiteBuild"."id" AND m."createdAt" >= $1)`,
    batch: BATCH,
  },
  { name: "WhatsappMessage", table: "WhatsappMessage", action: "delete", olderThan: { column: "timestamp", days: 730 }, batch: BATCH },
  { name: "ActivityLog", table: "ActivityLog", action: "delete", olderThan: { column: "createdAt", days: 730 }, batch: BATCH },
  { name: "VaultAudit", table: "VaultAudit", action: "delete", olderThan: { column: "createdAt", days: 730 }, batch: BATCH },
  { name: "AgencyPreviewAudit", table: "AgencyPreviewAudit", action: "delete", olderThan: { column: "createdAt", days: 730 }, batch: BATCH },
  // Resolved platform-health problems (open ones have resolvedAt NULL and are never matched).
  { name: "PlatformIssue", table: "PlatformIssue", action: "delete", olderThan: { column: "resolvedAt", days: 90 }, batch: BATCH },
  // Run history: large JSON / log fields reset after 180 days; the rows stay (counts, status, timings).
  // Only finished runs, so a long-running job never loses its input.
  { name: "SkillRun", table: "SkillRun", action: "null", columns: { input: "'{}'::jsonb", output: "NULL", error: "NULL" }, olderThan: { column: "queuedAt", days: 180 }, extraWhere: `"status" NOT IN ('QUEUED', 'RUNNING')`, batch: BATCH },
  { name: "BlogContentRun", table: "BlogContentRun", action: "null", columns: { message: "NULL" }, olderThan: { column: "startedAt", days: 180 }, extraWhere: `"status" <> 'RUNNING'`, batch: BATCH },
  { name: "VideoRun", table: "VideoRun", action: "null", columns: { error: "NULL", summary: "NULL" }, olderThan: { column: "createdAt", days: 180 }, extraWhere: `"status" <> 'RUNNING'`, batch: BATCH },
  { name: "SeoScan", table: "SeoScan", action: "null", columns: { candidates: "NULL", message: "NULL" }, olderThan: { column: "startedAt", days: 180 }, extraWhere: `"status" <> 'RUNNING'`, batch: BATCH },
  { name: "MapGridRun", table: "MapGridRun", action: "null", columns: { points: "'[]'::jsonb", competitors: "'[]'::jsonb" }, olderThan: { column: "ranAt", days: 180 }, extraWhere: `"baseline" = false`, batch: BATCH },
];

/** Models whose rows are deleted by an FK cascade from a model that has a rule. */
export const CASCADES_WITH: Record<string, string> = {
  AgentMessage: "AgentConversation",
  AgentChatMessage: "AgentChat",
  AgentFile: "AgentChat",
  WebsiteMessage: "WebsiteBuild",
  WebsiteFile: "WebsiteBuild",
};

const CONFIG = "configuration or lookup data: one row per user, agency, client or setting, it does not grow with activity";
const OWNED = "business record owned by the client or project: kept for the life of its parent and removed by the parent's cascade";
const VERSIONED = "small per-client or per-record history that grows with edits, not with traffic: kept for audit";

/** Models with no retention rule, each with the reason. */
export const KEPT_FOR_GOOD: Record<string, string> = {
  // Configuration, lookups and tenants
  Department: CONFIG, User: CONFIG, Project: CONFIG, ClientAccount: CONFIG, Subproject: CONFIG, Column: CONFIG,
  ClientService: CONFIG, ServicePackageConfig: CONFIG, ServiceGroup: CONFIG, Offering: CONFIG, FormSection: CONFIG,
  Question: CONFIG, OfferingSection: CONFIG, UserNotificationPreference: CONFIG, PushSubscription: CONFIG,
  Invitation: CONFIG, AgentAccessKey: CONFIG, ProjectTemplate: CONFIG, TemplateColumn: CONFIG, TemplateTask: CONFIG,
  TemplateSubtask: CONFIG, TemplateSubtaskLink: CONFIG, SystemSettings: CONFIG, Automation: CONFIG, AutomationClient: CONFIG,
  WhatsappConnection: CONFIG, WhatsappGroup: CONFIG, ApiKey: CONFIG, Client: CONFIG, Agent: CONFIG, GlobalAgentProject: CONFIG,
  ClientProjectLink: CONFIG, Skill: CONFIG, ScheduledSkill: CONFIG, AgentSkill: CONFIG, EmailTemplate: CONFIG, GhlLocation: CONFIG,
  ApprovalBoard: CONFIG, LsaAutomationConfig: CONFIG, GbpLocationLink: CONFIG, ClientConnection: CONFIG, ClientDataSource: CONFIG,
  ClientDataSourceId: "identity of a connected property: analytics rows keep its key, so it is deactivated, never deleted",
  GbpAutomationConfig: CONFIG, TeamAgentKey: CONFIG, ClientFile: OWNED,
  PhotoAutomationConfig: CONFIG, VaultCollection: CONFIG, BlogAutomationConfig: CONFIG, YoutubeConnection: CONFIG, Agency: CONFIG,
  AgencyIntakeLink: CONFIG, AgencySignInLink: CONFIG, AgencyInvite: CONFIG, AgencyConnection: CONFIG, AgencyGoogleLogin: CONFIG, ClientReportLink: CONFIG, ClientReportNote: CONFIG, PlatformConnection: CONFIG, MetaConnection: CONFIG,
  ClientPlan: CONFIG, ClientGoals: CONFIG, ClientWorkHidden: CONFIG, ClientAccessLink: CONFIG, ClientAccessItem: CONFIG,
  SocialConnection: CONFIG, MuseKey: CONFIG, VideoPreset: CONFIG, SeoFixConfig: CONFIG, SeoUtilsLink: CONFIG, MapGrid: CONFIG,
  ProjectOnboarding: CONFIG, OnboardingStepState: CONFIG,
  // Client and project records
  Task: OWNED, TaskLink: OWNED, Subtask: OWNED, SubtaskLink: OWNED, Comment: OWNED, EmailReply: OWNED, Attachment: OWNED,
  Reminder: OWNED, ForumMention: OWNED, ProjectOverview: OWNED, OverviewCredential: OWNED, OverviewChecklistItem: OWNED,
  OverviewLink: OWNED, OverviewFile: OWNED, ProjectMessage: OWNED, ProjectMessageAttachment: OWNED, ProjectMessageReadCursor: OWNED,
  KnowledgeDocument: OWNED, KnowledgeChunk: OWNED, AgentMemory: OWNED, ContentOutput: OWNED, ClientUpdate: OWNED, ClientUpdateTask: OWNED,
  ApprovalItem: OWNED, AnalyticsSnapshot: OWNED, AiVisibilityRun: OWNED, ClientReportBrief: OWNED, MonthlyHighlight: OWNED, IndustryUpdate: OWNED,
  LsaLead: OWNED, LsaMessage: OWNED, GbpReviewRecord: OWNED, GbpPost: OWNED, ClientSocialPost: OWNED, PhotoCandidate: OWNED, VaultEntry: OWNED,
  BlogTopic: OWNED, BlogKeywordResearch: OWNED, BlogPost: OWNED, BlogVideo: OWNED, BlogVideoShare: OWNED, SocialPost: OWNED,
  IntakeSubmission: OWNED, CallrailLead: OWNED, VideoProject: OWNED, VideoSource: OWNED, VideoMessage: OWNED, VideoVersion: OWNED,
  SeoFix: OWNED, SeoUtilsLinkChange: OWNED, MapGridKeyword: OWNED, SeoUtilsSync: OWNED, ClientWorkItem: OWNED, ClientMonthlyReport: OWNED, AgentDeliverable: OWNED,
  AutomationRuleVersion: VERSIONED,
  // Agent usage counters (one row per agency per month): kept as usage history, like a ledger.
  AgentUsage: "monthly agent usage counters: one small row per agency per month, kept as usage history",
};
