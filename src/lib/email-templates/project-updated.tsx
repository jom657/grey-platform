import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ProjectUpdatedEmailProps {
  recipientName: string;
  updaterName: string;
  projectName: string;
  changes: string[];
  projectUrl: string;
  unsubscribeUrl: string;
}

export function ProjectUpdatedEmail({
  recipientName,
  updaterName,
  projectName,
  changes,
  projectUrl,
  unsubscribeUrl,
}: ProjectUpdatedEmailProps) {
  return (
    <BaseLayout
      previewText={`Project updated: ${projectName}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{updaterName}</strong> updated the project{' '}
        <strong>{projectName}</strong>:
      </Text>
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
      <Button href={projectUrl} style={button}>
        View Project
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

const changesContainer = {
  margin: '0 0 24px 0',
  padding: '12px 16px',
  backgroundColor: '#f0fdf4',
  borderRadius: '8px',
};

const changesHeader = {
  fontSize: '14px',
  fontWeight: '600',
  color: '#166534',
  margin: '0 0 8px 0',
};

const changeItem = {
  fontSize: '14px',
  lineHeight: '20px',
  color: '#15803d',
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

export default ProjectUpdatedEmail;
