import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ApprovalReviewRequestedEmailProps {
  recipientName: string;
  boardName: string;
  pendingCount: number;
  projectName: string;
  reviewUrl: string;
  unsubscribeUrl: string;
}

export function ApprovalReviewRequestedEmail({
  recipientName,
  boardName,
  pendingCount,
  projectName,
  reviewUrl,
  unsubscribeUrl,
}: ApprovalReviewRequestedEmailProps) {
  return (
    <BaseLayout
      previewText={`${pendingCount} item(s) in ${boardName} need your review`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{pendingCount}</strong> item{pendingCount === 1 ? '' : 's'} in{' '}
        <strong>{boardName}</strong> on <strong>{projectName}</strong>{' '}
        {pendingCount === 1 ? 'is' : 'are'} ready for your approval.
      </Text>
      <Text style={paragraph}>
        Open the board to approve each item or request changes.
      </Text>
      <Button href={reviewUrl} style={button}>
        Review now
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

export default ApprovalReviewRequestedEmail;
