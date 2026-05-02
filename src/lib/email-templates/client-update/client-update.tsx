import { Text } from '@react-email/components'
import * as React from 'react'
import { ClientUpdateBaseLayout } from './base-layout'
import { SectionHeader } from './components/section-header'
import { TaskList, type TaskListEntry } from './components/task-list'
import { LinksBlock } from './components/links-block'
import { AttachmentsBlock, type AttachmentItem } from './components/attachments-block'

export interface ClientUpdateEmailProps {
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  clientName: string
  subject: string
  /** Pre-rendered markdown body (already converted to HTML server-side). */
  bodyHtml: string
  completedEntries: TaskListEntry[]
  ongoingEntries: TaskListEntry[]
  issueEntries: TaskListEntry[]
  links: { label: string; url: string }[]
  inlineAttachments: AttachmentItem[]
  reporterName: string
}

export function ClientUpdateEmail(props: ClientUpdateEmailProps) {
  const {
    agencyName,
    agencyLogoUrl,
    agencyPrimaryColor = '#0EA5E9',
    clientName,
    subject,
    bodyHtml,
    completedEntries,
    ongoingEntries,
    issueEntries,
    links,
    inlineAttachments,
    reporterName,
  } = props
  return (
    <ClientUpdateBaseLayout
      previewText={subject}
      agencyName={agencyName}
      agencyLogoUrl={agencyLogoUrl}
      agencyPrimaryColor={agencyPrimaryColor}
    >
      <Text style={{ fontSize: '15px', color: '#1f2a37', margin: '0 0 12px 0' }}>
        Hi {clientName},
      </Text>
      <div
        style={{ fontSize: '14px', color: '#374151', lineHeight: '1.6' }}
        dangerouslySetInnerHTML={{ __html: bodyHtml }}
      />

      {completedEntries.length > 0 && (
        <>
          <SectionHeader icon="✅" label="Completed" />
          <TaskList entries={completedEntries} mode="completed" />
        </>
      )}
      {ongoingEntries.length > 0 && (
        <>
          <SectionHeader icon="🔧" label="In Progress" />
          <TaskList entries={ongoingEntries} mode="ongoing" />
        </>
      )}
      {issueEntries.length > 0 && (
        <>
          <SectionHeader icon="⚠️" label="Issues" />
          <TaskList entries={issueEntries} mode="issue" />
        </>
      )}

      <LinksBlock links={links} color={agencyPrimaryColor} />
      <AttachmentsBlock items={inlineAttachments} />

      <Text style={{ fontSize: '14px', color: '#374151', marginTop: '24px' }}>
        Best,
        <br />
        {reporterName}
      </Text>
    </ClientUpdateBaseLayout>
  )
}
