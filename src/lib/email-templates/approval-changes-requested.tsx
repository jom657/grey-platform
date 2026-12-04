import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ApprovalChangesRequestedEmailProps {
  recipientName: string;
  boardName: string;
  itemLabel: string;
  reason: string;
  deciderName: string;
  boardUrl: string;
  unsubscribeUrl: string;
}

export function ApprovalChangesRequestedEmail({
  recipientName,
  boardName,
  itemLabel,
  reason,
  deciderName,
  boardUrl,
  unsubscribeUrl,
}: ApprovalChangesRequestedEmailProps) {
  return (
    <BaseLayout
      previewText={`${deciderName} requested changes on ${itemLabel}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{deciderName}</strong> requested changes on{' '}
        <strong>{itemLabel}</strong> in <strong>{boardName}</strong>.
      </Text>

      {reason && (
        <div style={reasonBox}>
          <Text style={reasonLabel}>What needs to change</Text>
          <Text style={reasonText}>{reason}</Text>
        </div>
      )}

      <Button href={boardUrl} style={button}>
        Open board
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

const reasonBox = {
  margin: '0 0 24px 0',
  padding: '16px',
  backgroundColor: '#fff7ed',
  borderRadius: '8px',
  borderLeft: '4px solid #f59e0b',
};

const reasonLabel = {
  fontSize: '12px',
  fontWeight: 600 as const,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.05em',
  color: '#92400e',
  margin: '0 0 6px 0',
};

const reasonText = {
  fontSize: '14px',
  lineHeight: '20px',
  color: '#1a1a1a',
  margin: '0',
  whiteSpace: 'pre-wrap' as const,
};

const button = {
  backgroundColor: '#334155',
  borderRadius: '6px',
  color: '#ffffff',
  fontSize: '14px',
  fontWeight: '600',
  textDecoration: 'none',
  textAlign: 'center' as const,
  display: 'inline-block',
  padding: '12px 24px',
};

export default ApprovalChangesRequestedEmail;
