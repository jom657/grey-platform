import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ClientInviteEmailProps {
  recipientName?: string;
  projectName: string;
  portalUrl: string;
  agencyName: string;
}

export function ClientInviteEmail({
  recipientName,
  projectName,
  portalUrl,
  agencyName,
}: ClientInviteEmailProps) {
  return (
    <BaseLayout previewText={`Welcome to ${agencyName} — your client portal is ready`}>
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        You&apos;ve been added to <strong>{projectName}</strong>. You can now view project progress, track tasks, and stay in the loop with the team.
      </Text>
      <Text style={paragraph}>
        No password needed — just enter your email and we&apos;ll send you a 6-digit sign-in code.
      </Text>
      <Button href={portalUrl} style={button}>
        Open your portal
      </Button>
      <Text style={helpText}>
        If you weren&apos;t expecting this, you can safely ignore this email.
      </Text>
    </BaseLayout>
  );
}

const greeting = {
  fontSize: '16px',
  lineHeight: '24px',
  color: '#0f172a',
  margin: '0 0 16px',
};

const paragraph = {
  fontSize: '14px',
  lineHeight: '22px',
  color: '#475569',
  margin: '0 0 16px',
};

const button = {
  backgroundColor: '#0ea5e9',
  color: '#ffffff',
  padding: '12px 22px',
  borderRadius: '8px',
  textDecoration: 'none',
  fontWeight: 600,
  fontSize: '14px',
  display: 'inline-block',
  margin: '8px 0 16px',
};

const helpText = {
  fontSize: '12px',
  lineHeight: '18px',
  color: '#94a3b8',
  margin: '16px 0 0',
};
