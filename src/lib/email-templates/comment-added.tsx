import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface CommentAddedEmailProps {
  recipientName: string;
  commenterName: string;
  taskTitle: string;
  projectName: string;
  commentPreview: string;
  taskUrl: string;
  unsubscribeUrl: string;
}

export function CommentAddedEmail({
  recipientName,
  commenterName,
  taskTitle,
  projectName,
  commentPreview,
  taskUrl,
  unsubscribeUrl,
}: CommentAddedEmailProps) {
  return (
    <BaseLayout
      previewText={`${commenterName} commented on: ${taskTitle}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{commenterName}</strong> added a comment on a task in{' '}
        <strong>{projectName}</strong>:
      </Text>
      <Text style={taskTitleStyle}>{taskTitle}</Text>
      <Text style={commentStyle}>
        &ldquo;{commentPreview}&rdquo;
      </Text>
      <Button href={taskUrl} style={button}>
        View Comment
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

const taskTitleStyle = {
  fontSize: '16px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 16px 0',
};

const commentStyle = {
  fontSize: '14px',
  lineHeight: '22px',
  color: '#525f7f',
  fontStyle: 'italic',
  margin: '0 0 24px 0',
  padding: '16px',
  backgroundColor: '#f8fafc',
  borderRadius: '8px',
  borderLeft: '4px solid #94a3b8',
};

const button = {
  backgroundColor: '#6366f1',
  borderRadius: '6px',
  color: '#ffffff',
  fontSize: '14px',
  fontWeight: '600',
  textDecoration: 'none',
  textAlign: 'center' as const,
  display: 'inline-block',
  padding: '12px 24px',
};

export default CommentAddedEmail;
