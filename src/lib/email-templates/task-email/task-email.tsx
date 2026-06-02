import { Text } from '@react-email/components'
import * as React from 'react'
import { ClientUpdateBaseLayout } from '../client-update/base-layout'
import { AttachmentsBlock, type AttachmentItem } from '../_shared/attachments-block'

export interface TaskEmailProps {
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  clientName: string
  subject: string
  /** Pre-rendered markdown body (already converted to HTML server-side). */
  bodyHtml: string
  inlineAttachments: AttachmentItem[]
}

export function TaskEmailTemplate(props: TaskEmailProps) {
  const {
    agencyName,
    agencyLogoUrl,
    agencyPrimaryColor = '#0EA5E9',
    clientName,
    subject,
    bodyHtml,
    inlineAttachments,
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
      <AttachmentsBlock items={inlineAttachments} />
      <Text style={{ fontSize: '14px', color: '#374151', marginTop: '24px' }}>
        Best,
        <br />
        {agencyName}
      </Text>
    </ClientUpdateBaseLayout>
  )
}

export default TaskEmailTemplate
