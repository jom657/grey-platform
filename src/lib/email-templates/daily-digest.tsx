import { Button, Hr, Section, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface DigestTask {
  id: string;
  title: string;
  projectName: string;
  type: 'assigned' | 'due_soon' | 'overdue' | 'comment' | 'mention';
  url: string;
}

export interface DailyDigestEmailProps {
  recipientName: string;
  date: string;
  tasks: DigestTask[];
  unsubscribeUrl: string;
}

export function DailyDigestEmail({
  recipientName,
  date,
  tasks,
  unsubscribeUrl,
}: DailyDigestEmailProps) {
  const assignedTasks = tasks.filter(t => t.type === 'assigned');
  const dueSoonTasks = tasks.filter(t => t.type === 'due_soon');
  const overdueTasks = tasks.filter(t => t.type === 'overdue');
  const commentTasks = tasks.filter(t => t.type === 'comment' || t.type === 'mention');

  return (
    <BaseLayout
      previewText={`Your daily digest - ${tasks.length} updates`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        Here&apos;s your daily summary for <strong>{date}</strong>:
      </Text>

      {assignedTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitle}>New Assignments ({assignedTasks.length})</Text>
          {assignedTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {dueSoonTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitleWarning}>Due Soon ({dueSoonTasks.length})</Text>
          {dueSoonTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {overdueTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitleDanger}>Overdue ({overdueTasks.length})</Text>
          {overdueTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {commentTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitle}>Comments & Mentions ({commentTasks.length})</Text>
          {commentTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {tasks.length === 0 && (
        <Text style={noUpdates}>No updates for today. Have a productive day!</Text>
      )}

      <Hr style={hr} />
      <Button href={process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'} style={button}>
        Go to Dashboard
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
  margin: '0 0 24px 0',
};

const section = {
  margin: '0 0 24px 0',
};

const sectionTitle = {
  fontSize: '14px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 12px 0',
  padding: '8px 12px',
  backgroundColor: '#f1f5f9',
  borderRadius: '4px',
};

const sectionTitleWarning = {
  ...sectionTitle,
  backgroundColor: '#fef3c7',
  color: '#b45309',
};

const sectionTitleDanger = {
  ...sectionTitle,
  backgroundColor: '#fee2e2',
  color: '#dc2626',
};

const taskItem = {
  fontSize: '14px',
  lineHeight: '20px',
  margin: '0 0 8px 0',
  paddingLeft: '12px',
};

const taskLink = {
  color: '#6366f1',
  textDecoration: 'none',
};

const projectLabel = {
  color: '#8898aa',
  fontSize: '12px',
};

const noUpdates = {
  fontSize: '14px',
  color: '#8898aa',
  textAlign: 'center' as const,
  padding: '24px',
};

const hr = {
  borderColor: '#e6ebf1',
  margin: '24px 0',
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

export default DailyDigestEmail;
