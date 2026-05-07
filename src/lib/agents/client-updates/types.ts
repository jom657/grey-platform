import type { UsageOrigin } from '@prisma/client'

export type TaskCategory = 'completed' | 'ongoing' | 'issue' | 'skip'

export interface ComposeInput {
  clientId: string
  projectId: string
  origin: UsageOrigin
  triggeredById: string
  scope?: {
    since?: Date | null
    includeOngoing?: boolean
    includeIssues?: boolean
    includeCompleted?: boolean
  }
}

export interface TaskBreakdownEntry {
  taskId: string
  taskTitle: string
  category: TaskCategory
  columnName: string
  subtasksDone: number
  subtasksTotal: number
  completedSubtaskTitles: string[]
}

export interface DraftLink {
  label: string
  url: string
}

export interface DraftPayload {
  subject: string
  bodyMarkdown: string
  links: DraftLink[]
  suggestedAttachmentIds: string[]
  taskBreakdown: TaskBreakdownEntry[]
  skillsUsed: string[]
}

export type AttachmentMode = 'inline' | 'file'

export interface AttachmentRef {
  attachmentId: string
  mode: AttachmentMode
}
