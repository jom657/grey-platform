import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface TaskUpdatedEmailProps {
  recipientName: string;
  updaterName: string;
  taskTitle: string;
  projectName: string;
  changes: string[];
  taskUrl: string;
  unsubscribeUrl: string;
}

export function TaskUpdatedEmail({
  recipientName,
  updaterName,
  taskTitle,
  projectName,
  changes,
  taskUrl,
  unsubscribeUrl,
}: TaskUpdatedEmailProps) {
  return (
    <BaseLayout
      previewText={`Task updated: ${taskTitle}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{updaterName}</strong> updated a task in{' '}
        <strong>{projectName}</strong>:
      </Text>
      <Text style={taskTitleStyle}>{taskTitle}</Text>
      {changes.length > 0 && (
        <div style={changesContainer}>
          <Text style={changesHeader}>Changes made:</Text>
          {changes.map((change, index) => (
            <Text key={index} style={changeItem}>
              • {change}
            </Text>
          ))}
        </div>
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
  margin: '0 0 16px 0',
  padding: '16px',
  backgroundColor: '#f8fafc',
  borderRadius: '8px',
  borderLeft: '4px solid #f59e0b',
};

const changesContainer = {
  margin: '0 0 24px 0',
  padding: '12px 16px',
  backgroundColor: '#fefce8',
  borderRadius: '8px',
};

const changesHeader = {
  fontSize: '14px',
  fontWeight: '600',
  color: '#854d0e',
  margin: '0 0 8px 0',
};

const changeItem = {
  fontSize: '14px',
  lineHeight: '20px',
  color: '#713f12',
  margin: '0 0 4px 0',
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

export default TaskUpdatedEmail;
