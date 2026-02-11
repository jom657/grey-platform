import { Button, Hr, Section, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface WeeklyStats {
  tasksCompleted: number;
  tasksAssigned: number;
  commentsReceived: number;
  overdueCount: number;
}

export interface WeeklyDigestTask {
  id: string;
  title: string;
  projectName: string;
  type: 'assigned' | 'due_soon' | 'overdue' | 'comment' | 'mention';
  url: string;
}

export interface WeeklyDigestEmailProps {
  recipientName: string;
  weekRange: string;
  stats: WeeklyStats;
  upcomingTasks: WeeklyDigestTask[];
  overdueTasks: WeeklyDigestTask[];
  unsubscribeUrl: string;
}

export function WeeklyDigestEmail({
  recipientName,
  weekRange,
  stats,
  upcomingTasks,
  overdueTasks,
  unsubscribeUrl,
}: WeeklyDigestEmailProps) {
  return (
    <BaseLayout
      previewText={`Your weekly digest - ${stats.tasksCompleted} tasks completed`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        Here&apos;s your weekly summary for <strong>{weekRange}</strong>:
      </Text>

      {/* Stats */}
      <Section style={statsSection}>
        <table style={statsTable}>
          <tbody>
            <tr>
              <td style={statCell}>
                <Text style={statNumber}>{stats.tasksCompleted}</Text>
                <Text style={statLabel}>Completed</Text>
              </td>
              <td style={statCell}>
                <Text style={statNumber}>{stats.tasksAssigned}</Text>
                <Text style={statLabel}>Assigned</Text>
              </td>
              <td style={statCell}>
                <Text style={statNumber}>{stats.commentsReceived}</Text>
                <Text style={statLabel}>Comments</Text>
              </td>
              <td style={statCell}>
                <Text style={statNumberDanger}>{stats.overdueCount}</Text>
                <Text style={statLabel}>Overdue</Text>
              </td>
            </tr>
          </tbody>
        </table>
      </Section>

      {overdueTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitleDanger}>Overdue Tasks ({overdueTasks.length})</Text>
          {overdueTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {upcomingTasks.length > 0 && (
        <Section style={section}>
          <Text style={sectionTitle}>Upcoming This Week ({upcomingTasks.length})</Text>
          {upcomingTasks.map((task) => (
            <Text key={task.id} style={taskItem}>
              <a href={task.url} style={taskLink}>{task.title}</a>
              <span style={projectLabel}> in {task.projectName}</span>
            </Text>
          ))}
        </Section>
      )}

      {upcomingTasks.length === 0 && overdueTasks.length === 0 && (
        <Text style={noUpdates}>
          No pending tasks. Enjoy your week!
        </Text>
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

const statsSection = {
  margin: '0 0 32px 0',
  padding: '16px',
  backgroundColor: '#f8fafc',
  borderRadius: '8px',
};

const statsTable = {
  width: '100%',
  borderCollapse: 'collapse' as const,
};

const statCell = {
  textAlign: 'center' as const,
  padding: '8px',
};

const statNumber = {
  fontSize: '28px',
  fontWeight: '700',
  color: '#6366f1',
  margin: '0 0 4px 0',
};

const statNumberDanger = {
  ...statNumber,
  color: '#dc2626',
};

const statLabel = {
  fontSize: '12px',
  color: '#8898aa',
  margin: '0',
  textTransform: 'uppercase' as const,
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

export default WeeklyDigestEmail;
