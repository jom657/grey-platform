SET lock_timeout = '5s';

-- CreateIndex
CREATE INDEX "ActivityLog_taskId_idx" ON "ActivityLog"("taskId");

-- CreateIndex
CREATE INDEX "ActivityLog_userId_idx" ON "ActivityLog"("userId");

-- CreateIndex
CREATE INDEX "AgentAccessKey_createdById_idx" ON "AgentAccessKey"("createdById");

-- CreateIndex
CREATE INDEX "AgentConversation_agentId_idx" ON "AgentConversation"("agentId");

-- CreateIndex
CREATE INDEX "AgentConversation_projectId_idx" ON "AgentConversation"("projectId");

-- CreateIndex
CREATE INDEX "AgentConversation_startedById_idx" ON "AgentConversation"("startedById");

-- CreateIndex
CREATE INDEX "AgentMemory_agentId_idx" ON "AgentMemory"("agentId");

-- CreateIndex
CREATE INDEX "AgentSkill_skillId_idx" ON "AgentSkill"("skillId");

-- CreateIndex
CREATE INDEX "ApiKey_createdById_idx" ON "ApiKey"("createdById");

-- CreateIndex
CREATE INDEX "ApprovalBoard_createdById_idx" ON "ApprovalBoard"("createdById");

-- CreateIndex
CREATE INDEX "ApprovalItem_decidedById_idx" ON "ApprovalItem"("decidedById");

-- CreateIndex
CREATE INDEX "Attachment_uploadedById_idx" ON "Attachment"("uploadedById");

-- CreateIndex
CREATE INDEX "Automation_createdById_idx" ON "Automation"("createdById");

-- CreateIndex
CREATE INDEX "Automation_skillId_idx" ON "Automation"("skillId");

-- CreateIndex
CREATE INDEX "AutomationClient_clientAccountId_idx" ON "AutomationClient"("clientAccountId");

-- CreateIndex
CREATE INDEX "CallrailLead_clientAccountId_idx" ON "CallrailLead"("clientAccountId");

-- CreateIndex
CREATE INDEX "Client_createdById_idx" ON "Client"("createdById");

-- CreateIndex
CREATE INDEX "ClientAccount_agencyId_idx" ON "ClientAccount"("agencyId");

-- CreateIndex
CREATE INDEX "ClientUpdate_emailTemplateId_idx" ON "ClientUpdate"("emailTemplateId");

-- CreateIndex
CREATE INDEX "ClientUpdate_triggeredById_idx" ON "ClientUpdate"("triggeredById");

-- CreateIndex
CREATE INDEX "Column_projectId_idx" ON "Column"("projectId");

-- CreateIndex
CREATE INDEX "Comment_authorId_idx" ON "Comment"("authorId");

-- CreateIndex
CREATE INDEX "Comment_taskId_idx" ON "Comment"("taskId");

-- CreateIndex
CREATE INDEX "EmailQueue_projectId_idx" ON "EmailQueue"("projectId");

-- CreateIndex
CREATE INDEX "EmailQueue_taskId_idx" ON "EmailQueue"("taskId");

-- CreateIndex
CREATE INDEX "EmailTemplate_createdById_idx" ON "EmailTemplate"("createdById");

-- CreateIndex
CREATE INDEX "EmailVerificationCode_expiresAt_idx" ON "EmailVerificationCode"("expiresAt");

-- CreateIndex
CREATE INDEX "Invitation_createdBy_idx" ON "Invitation"("createdBy");

-- CreateIndex
CREATE INDEX "KnowledgeDocument_createdById_idx" ON "KnowledgeDocument"("createdById");

-- CreateIndex
CREATE INDEX "MuseAuditLog_createdAt_idx" ON "MuseAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "MuseKey_createdById_idx" ON "MuseKey"("createdById");

-- CreateIndex
CREATE INDEX "Notification_taskId_idx" ON "Notification"("taskId");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "OfferingSection_sectionId_idx" ON "OfferingSection"("sectionId");

-- CreateIndex
CREATE INDEX "OverviewChecklistItem_overviewId_idx" ON "OverviewChecklistItem"("overviewId");

-- CreateIndex
CREATE INDEX "OverviewCredential_overviewId_idx" ON "OverviewCredential"("overviewId");

-- CreateIndex
CREATE INDEX "OverviewFile_overviewId_idx" ON "OverviewFile"("overviewId");

-- CreateIndex
CREATE INDEX "OverviewFile_uploadedById_idx" ON "OverviewFile"("uploadedById");

-- CreateIndex
CREATE INDEX "OverviewLink_overviewId_idx" ON "OverviewLink"("overviewId");

-- CreateIndex
CREATE INDEX "Project_ownerId_idx" ON "Project"("ownerId");

-- CreateIndex
CREATE INDEX "ProjectMessage_authorId_idx" ON "ProjectMessage"("authorId");

-- CreateIndex
CREATE INDEX "ProjectMessage_replyToId_idx" ON "ProjectMessage"("replyToId");

-- CreateIndex
CREATE INDEX "ProjectMessageAttachment_messageId_idx" ON "ProjectMessageAttachment"("messageId");

-- CreateIndex
CREATE INDEX "ProjectMessageReadCursor_projectId_idx" ON "ProjectMessageReadCursor"("projectId");

-- CreateIndex
CREATE INDEX "ProjectTemplate_createdById_idx" ON "ProjectTemplate"("createdById");

-- CreateIndex
CREATE INDEX "Reminder_taskId_idx" ON "Reminder"("taskId");

-- CreateIndex
CREATE INDEX "ScheduledSkill_createdById_idx" ON "ScheduledSkill"("createdById");

-- CreateIndex
CREATE INDEX "SeoFix_scanId_idx" ON "SeoFix"("scanId");

-- CreateIndex
CREATE INDEX "Skill_createdById_idx" ON "Skill"("createdById");

-- CreateIndex
CREATE INDEX "SkillRun_agentId_idx" ON "SkillRun"("agentId");

-- CreateIndex
CREATE INDEX "SkillRun_clientAccountId_idx" ON "SkillRun"("clientAccountId");

-- CreateIndex
CREATE INDEX "SkillRun_conversationId_idx" ON "SkillRun"("conversationId");

-- CreateIndex
CREATE INDEX "SkillRun_skillId_idx" ON "SkillRun"("skillId");

-- CreateIndex
CREATE INDEX "Subproject_departmentId_idx" ON "Subproject"("departmentId");

-- CreateIndex
CREATE INDEX "Subtask_assigneeId_idx" ON "Subtask"("assigneeId");

-- CreateIndex
CREATE INDEX "Subtask_taskId_idx" ON "Subtask"("taskId");

-- CreateIndex
CREATE INDEX "SubtaskLink_subtaskId_idx" ON "SubtaskLink"("subtaskId");

-- CreateIndex
CREATE INDEX "Task_columnId_idx" ON "Task"("columnId");

-- CreateIndex
CREATE INDEX "Task_creatorId_idx" ON "Task"("creatorId");

-- CreateIndex
CREATE INDEX "Task_defaultEmailTemplateId_idx" ON "Task"("defaultEmailTemplateId");

-- CreateIndex
CREATE INDEX "Task_projectId_idx" ON "Task"("projectId");

-- CreateIndex
CREATE INDEX "Task_dueDate_idx" ON "Task"("dueDate");

-- CreateIndex
CREATE INDEX "TemplateColumn_templateId_idx" ON "TemplateColumn"("templateId");

-- CreateIndex
CREATE INDEX "TemplateSubtask_assigneeId_idx" ON "TemplateSubtask"("assigneeId");

-- CreateIndex
CREATE INDEX "TemplateSubtask_taskId_idx" ON "TemplateSubtask"("taskId");

-- CreateIndex
CREATE INDEX "TemplateSubtaskLink_subtaskId_idx" ON "TemplateSubtaskLink"("subtaskId");

-- CreateIndex
CREATE INDEX "TemplateTask_columnId_idx" ON "TemplateTask"("columnId");

-- CreateIndex
CREATE INDEX "TemplateTask_defaultEmailTemplateId_idx" ON "TemplateTask"("defaultEmailTemplateId");

-- CreateIndex
CREATE INDEX "TemplateTask_templateId_idx" ON "TemplateTask"("templateId");

-- CreateIndex
CREATE INDEX "VideoMessage_runId_idx" ON "VideoMessage"("runId");

-- CreateIndex
CREATE INDEX "VideoProject_clientAccountId_idx" ON "VideoProject"("clientAccountId");

-- CreateIndex
CREATE INDEX "VideoProject_createdById_idx" ON "VideoProject"("createdById");

-- CreateIndex
CREATE INDEX "VideoProject_presetId_idx" ON "VideoProject"("presetId");

-- CreateIndex
CREATE INDEX "VideoVersion_runId_idx" ON "VideoVersion"("runId");

-- CreateIndex
CREATE INDEX "WhatsappGroup_defaultSubprojectId_idx" ON "WhatsappGroup"("defaultSubprojectId");

-- CreateIndex
CREATE INDEX "WhatsappMessage_taskId_idx" ON "WhatsappMessage"("taskId");

-- CreateIndex
CREATE INDEX "WhatsappMessage_timestamp_idx" ON "WhatsappMessage"("timestamp");
