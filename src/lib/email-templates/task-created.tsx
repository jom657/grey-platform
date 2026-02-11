import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface TaskCreatedEmailProps {
  recipientName: string;
  creatorName: string;
  taskTitle: string;
  taskDescription?: string;
  projectName: string;
  taskUrl: string;
  unsubscribeUrl: string;
}

export function TaskCreatedEmail({
  recipientName,
  creatorName,
  taskTitle,
  taskDescription,
  projectName,
  taskUrl,
  unsubscribeUrl,
}: TaskCreatedEmailProps) {
  return (
    <BaseLayout
      previewText={`New task created: ${taskTitle} in ${projectName}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{creatorName}</strong> created a new task in{' '}
        <strong>{projectName}</strong>:
      </Text>
      <Text style={taskTitleStyle}>{taskTitle}</Text>
      {taskDescription && (
        <Text style={descriptionStyle}>{taskDescription}</Text>
      )}
      <Button href={taskUrl} style={button}>
        View Task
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
  fontSize: '18px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 8px 0',
  padding: '16px',
  backgroundColor: '#f8fafc',
  borderRadius: '8px',
  borderLeft: '4px solid #22c55e',
};

const descriptionStyle = {
  fontSize: '14px',
  lineHeight: '20px',
  color: '#64748b',
  margin: '0 0 24px 0',
  padding: '0 16px',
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

export default TaskCreatedEmail;
