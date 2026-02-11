import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface TaskDueSoonEmailProps {
  recipientName: string;
  taskTitle: string;
  projectName: string;
  dueDate: string;
  timeRemaining: string;
  taskUrl: string;
  unsubscribeUrl: string;
}

export function TaskDueSoonEmail({
  recipientName,
  taskTitle,
  projectName,
  dueDate,
  timeRemaining,
  taskUrl,
  unsubscribeUrl,
}: TaskDueSoonEmailProps) {
  return (
    <BaseLayout
      previewText={`Task due soon: ${taskTitle} - ${timeRemaining}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        A task in <strong>{projectName}</strong> is due soon:
      </Text>
      <Text style={taskTitleStyle}>{taskTitle}</Text>
      <Text style={dueDateStyle}>
        Due: {dueDate} ({timeRemaining})
      </Text>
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
  backgroundColor: '#fef3c7',
  borderRadius: '8px',
  borderLeft: '4px solid #f59e0b',
};

const dueDateStyle = {
  fontSize: '14px',
  color: '#b45309',
  fontWeight: '500',
  margin: '0 0 24px 0',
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

export default TaskDueSoonEmail;
