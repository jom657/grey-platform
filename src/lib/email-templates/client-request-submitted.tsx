import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ClientRequestSubmittedEmailProps {
  recipientName: string;
  submitterName: string;
  category: string;
  urgency: string;
  titlePreview: string;
  descriptionPreview: string;
  projectName: string;
  taskUrl: string;
  unsubscribeUrl: string;
}

const CATEGORY_LABEL: Record<string, string> = {
  FEATURE: 'Feature request',
  BUG: 'Bug',
  CONTENT: 'Content change',
  SEO_CONCERN: 'SEO concern',
  OTHER: 'Other',
};

const URGENCY_BG: Record<string, string> = {
  LOW: '#e5e7eb',
  MEDIUM: '#fde68a',
  HIGH: '#fecaca',
};
const URGENCY_FG: Record<string, string> = {
  LOW: '#374151',
  MEDIUM: '#92400e',
  HIGH: '#991b1b',
};

export function ClientRequestSubmittedEmail({
  recipientName,
  submitterName,
  category,
  urgency,
  titlePreview,
  descriptionPreview,
  projectName,
  taskUrl,
  unsubscribeUrl,
}: ClientRequestSubmittedEmailProps) {
  return (
    <BaseLayout
      previewText={`${submitterName} submitted a request in ${projectName}: ${titlePreview}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{submitterName}</strong> submitted a new request in{' '}
        <strong>{projectName}</strong>:
      </Text>

      <Text style={titleStyle}>{titlePreview}</Text>

      <div style={pillRow}>
        <span style={pillBase}>
          {CATEGORY_LABEL[category] ?? category}
        </span>
        <span
          style={{
            ...pillBase,
            backgroundColor: URGENCY_BG[urgency] ?? URGENCY_BG.LOW,
            color: URGENCY_FG[urgency] ?? URGENCY_FG.LOW,
            marginLeft: '8px',
          }}
        >
          {urgency} priority
        </span>
      </div>

      {descriptionPreview && (
        <Text style={descriptionStyle}>{descriptionPreview}</Text>
      )}

      <Button href={taskUrl} style={button}>
        Open ticket
      </Button>
    </BaseLayout>
  );
}

const greeting = {
  fontSize: '16px',
  lineHeight: '24px',
  color: '#1a1a1a',
  margin: '0 0 16px 0',
};

const paragraph = {
  fontSize: '14px',
  lineHeight: '24px',
  color: '#525f7f',
  margin: '0 0 16px 0',
};

const titleStyle = {
  fontSize: '18px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 12px 0',
  padding: '16px',
  backgroundColor: '#f8fafc',
  borderRadius: '8px',
  borderLeft: '4px solid #6366f1',
};

const pillRow = {
  margin: '0 0 16px 0',
};

const pillBase = {
  display: 'inline-block',
  padding: '4px 10px',
  borderRadius: '9999px',
  backgroundColor: '#eef2ff',
  color: '#4338ca',
  fontSize: '12px',
  fontWeight: 600 as const,
};

const descriptionStyle = {
  fontSize: '14px',
  lineHeight: '20px',
  color: '#64748b',
  margin: '0 0 24px 0',
  padding: '0 4px',
  whiteSpace: 'pre-wrap' as const,
};

const button = {
  backgroundColor: '#18cfe3',
  borderRadius: '6px',
  color: '#ffffff',
  fontSize: '14px',
  fontWeight: '600',
  textDecoration: 'none',
  textAlign: 'center' as const,
  display: 'inline-block',
  padding: '12px 24px',
};

export default ClientRequestSubmittedEmail;
