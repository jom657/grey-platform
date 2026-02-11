import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ProjectInvitationEmailProps {
  recipientName: string;
  inviterName: string;
  projectName: string;
  projectDescription?: string;
  projectUrl: string;
  unsubscribeUrl: string;
}

export function ProjectInvitationEmail({
  recipientName,
  inviterName,
  projectName,
  projectDescription,
  projectUrl,
  unsubscribeUrl,
}: ProjectInvitationEmailProps) {
  return (
    <BaseLayout
      previewText={`${inviterName} invited you to join: ${projectName}`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{inviterName}</strong> invited you to join a project:
      </Text>
      <Text style={projectTitleStyle}>{projectName}</Text>
      {projectDescription && (
        <Text style={descriptionStyle}>{projectDescription}</Text>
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

const projectTitleStyle = {
  fontSize: '20px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 8px 0',
  padding: '16px',
  backgroundColor: '#ecfdf5',
  borderRadius: '8px',
  borderLeft: '4px solid #10b981',
};

const descriptionStyle = {
  fontSize: '14px',
  lineHeight: '22px',
  color: '#525f7f',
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

export default ProjectInvitationEmail;
