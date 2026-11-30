// Which agency owns each row (spec §6.4 tenant data layer).
//
// TENANT_MODELS: rows that belong to one agency through a chain of relations
//   ending at ClientAccount (whose agencyId is the owner). `parent` is the first
//   link (its foreign key and model), used to check new rows point at the
//   agency's own records.
// CATALOG_MODELS: shared, agency-neutral definitions (onboarding questions,
//   service packages, automation definitions). Readable through tenantDb,
//   never writable there.
// PLATFORM_ONLY_MODELS: platform-team data (users, AI Agents, LSA leads, SEO
//   utilities, settings, credentials...). tenantDb refuses them.
//
// Every model in prisma/schema.prisma is in exactly one list
// (__tests__/model-paths.test.ts fails the build otherwise).

export class TenantModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantModelError";
  }
}

export interface TenantSpec {
  /** Relation names from this model down to ClientAccount ([] for ClientAccount itself). */
  chain: readonly string[];
  /** The first link: foreign key on this model and the model it points at. */
  parent: { fk: string; model: string } | null;
}

const PARENTS: Record<string, [relation: string, fk: string, model: string]> = {
  Project: ["clientAccount", "clientAccountId", "ClientAccount"],
  ClientService: ["clientAccount", "clientAccountId", "ClientAccount"],
  ForumMention: ["clientAccount", "clientAccountId", "ClientAccount"],
  AutomationClient: ["clientAccount", "clientAccountId", "ClientAccount"],
  GbpLocationLink: ["clientAccount", "clientAccountId", "ClientAccount"],
  GbpReviewRecord: ["clientAccount", "clientAccountId", "ClientAccount"],
  GbpAutomationConfig: ["clientAccount", "clientAccountId", "ClientAccount"],
  GbpPost: ["clientAccount", "clientAccountId", "ClientAccount"],
  PhotoAutomationConfig: ["clientAccount", "clientAccountId", "ClientAccount"],
  PhotoCandidate: ["clientAccount", "clientAccountId", "ClientAccount"],
  VaultCollection: ["clientAccount", "clientAccountId", "ClientAccount"],
  VaultEntry: ["clientAccount", "clientAccountId", "ClientAccount"],
  BlogAutomationConfig: ["clientAccount", "clientAccountId", "ClientAccount"],
  BlogTopic: ["clientAccount", "clientAccountId", "ClientAccount"],
  BlogContentRun: ["clientAccount", "clientAccountId", "ClientAccount"],
  BlogKeywordResearch: ["clientAccount", "clientAccountId", "ClientAccount"],
  BlogPost: ["clientAccount", "clientAccountId", "ClientAccount"],
  YoutubeConnection: ["clientAccount", "clientAccountId", "ClientAccount"],
  CallrailLead: ["clientAccount", "clientAccountId", "ClientAccount"],
  MetaConnection: ["clientAccount", "clientAccountId", "ClientAccount"],
  SocialConnection: ["clientAccount", "clientAccountId", "ClientAccount"],
  VideoProject: ["clientAccount", "clientAccountId", "ClientAccount"],
  SeoFixConfig: ["clientAccount", "clientAccountId", "ClientAccount"],
  SeoScan: ["clientAccount", "clientAccountId", "ClientAccount"],
  SeoFix: ["clientAccount", "clientAccountId", "ClientAccount"],

  Subproject: ["project", "projectId", "Project"],
  Column: ["project", "projectId", "Project"],
  Task: ["project", "projectId", "Project"],
  ProjectOnboarding: ["project", "projectId", "Project"],
  ProjectOverview: ["project", "projectId", "Project"],
  ActivityLog: ["project", "projectId", "Project"],
  ProjectMessage: ["project", "projectId", "Project"],
  ProjectMessageReadCursor: ["project", "projectId", "Project"],
  WhatsappGroup: ["project", "projectId", "Project"],
  ClientUpdate: ["project", "projectId", "Project"],
  ApprovalBoard: ["project", "projectId", "Project"],
  MuseKey: ["project", "projectId", "Project"],

  TaskLink: ["task", "taskId", "Task"],
  Subtask: ["task", "taskId", "Task"],
  Comment: ["task", "taskId", "Task"],
  EmailReply: ["task", "taskId", "Task"],
  Attachment: ["task", "taskId", "Task"],
  SubtaskLink: ["subtask", "subtaskId", "Subtask"],
  OnboardingStepState: ["onboarding", "onboardingId", "ProjectOnboarding"],
  OverviewCredential: ["overview", "overviewId", "ProjectOverview"],
  OverviewChecklistItem: ["overview", "overviewId", "ProjectOverview"],
  OverviewLink: ["overview", "overviewId", "ProjectOverview"],
  OverviewFile: ["overview", "overviewId", "ProjectOverview"],
  ProjectMessageAttachment: ["message", "messageId", "ProjectMessage"],
  WhatsappMessage: ["group", "groupId", "WhatsappGroup"],
  ClientUpdateTask: ["clientUpdate", "clientUpdateId", "ClientUpdate"],
  ApprovalItem: ["board", "boardId", "ApprovalBoard"],
  BlogVideo: ["blogPost", "blogPostId", "BlogPost"],
  SocialPost: ["blogPost", "blogPostId", "BlogPost"],
  BlogVideoShare: ["blogVideo", "blogVideoId", "BlogVideo"],
  VideoSource: ["project", "projectId", "VideoProject"],
  VideoRun: ["project", "projectId", "VideoProject"],
  VideoMessage: ["project", "projectId", "VideoProject"],
  VideoVersion: ["project", "projectId", "VideoProject"],
};

function chainOf(model: string, seen: string[] = []): string[] {
  if (model === "ClientAccount") return [];
  const p = PARENTS[model];
  if (!p || seen.includes(model)) throw new TenantModelError(`No tenant path for ${model}`);
  return [p[0], ...chainOf(p[2], [...seen, model])];
}

export const TENANT_MODELS: Readonly<Record<string, TenantSpec>> = Object.freeze({
  ClientAccount: { chain: [], parent: null },
  ...Object.fromEntries(
    Object.entries(PARENTS).map(([model, [, fk, parent]]) => [model, { chain: chainOf(model), parent: { fk, model: parent } }])
  ),
});

export const CATALOG_MODELS: readonly string[] = Object.freeze([
  "ServicePackageConfig",
  "ServiceGroup",
  "Offering",
  "FormSection",
  "Question",
  "OfferingSection",
  "Automation",
]);

export const PLATFORM_ONLY_MODELS: readonly string[] = Object.freeze([
  // People, access and settings
  "Department", "User", "Invitation", "PasswordResetToken", "EmailVerificationCode", "AgentAccessKey", "ApiKey",
  "SystemSettings", "UserNotificationPreference", "PushSubscription", "Notification", "Reminder", "EmailQueue",
  // Agencies and their credentials (read through dedicated helpers, never tenantDb)
  "Agency", "AgencySignInLink", "AgencyConnection", "AgencyIntakeLink", "IntakeSubmission", "PlatformConnection",
  // Templates and team libraries
  "ProjectTemplate", "TemplateColumn", "TemplateTask", "TemplateSubtask", "TemplateSubtaskLink", "EmailTemplate",
  "VideoPreset", "AutomationRuleVersion",
  // AI Agents module (platform team only)
  "Client", "Agent", "GlobalAgentProject", "ClientProjectLink", "KnowledgeDocument", "KnowledgeChunk",
  "AgentConversation", "AgentMessage", "AgentMemory", "Skill", "ScheduledSkill", "AgentSkill", "SkillRun", "ContentOutput",
  // Integrations and team tools keyed by external ids, not by client account
  "WhatsappConnection", "GhlLocation", "GhlWebhookEvent", "LsaAutomationConfig", "LsaLead", "LsaMessage",
  "AnalyticsSnapshot", "ClientReportBrief", "MonthlyHighlight", "IndustryUpdate", "MuseAuditLog", "VaultAudit",
  "SeoUtilsLink", "SeoUtilsLinkChange", "SeoUtilsSync", "MapGridRun", "MapGridKeyword",
]);
