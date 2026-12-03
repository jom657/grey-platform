import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';
import { getPlatformBrand } from '@/lib/platform/brand';

export interface UserInvitationEmailProps {
  /** Defaults to the platform brand (team mail). */
  brandName?: string;
  recipientName?: string;
  recipientEmail: string;
  inviterName: string;
  role: string;
  acceptUrl: string;
  expiresInDays: number;
}

export function UserInvitationEmail({
  recipientName,
  recipientEmail,
  inviterName,
  role,
  acceptUrl,
  expiresInDays,
  brandName,
}: UserInvitationEmailProps) {
  const roleDisplay = role.charAt(0) + role.slice(1).toLowerCase();
  const name = brandName ?? getPlatformBrand().name;

  return (
    <BaseLayout
      previewText={`${inviterName} invited you to join ${name}`}
      brandName={name}
    >
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        <strong>{inviterName}</strong> has invited you to join {name} as a <strong>{roleDisplay}</strong>.
      </Text>
      <Text style={paragraph}>
        Click the button below to create your account and get started:
      </Text>
      <Button href={acceptUrl} style={button}>
        Accept Invitation
      </Button>
      <Text style={expirationNotice}>
        This invitation will expire in {expiresInDays} {expiresInDays === 1 ? 'day' : 'days'}.
      </Text>
      <Text style={helpText}>
        If you didn&apos;t expect this invitation, you can safely ignore this email.
      </Text>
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
  backgroundColor: '#6366f1',
  borderRadius: '6px',
  color: '#ffffff',
  fontSize: '14px',
  fontWeight: '600',
  textDecoration: 'none',
  textAlign: 'center' as const,
  display: 'inline-block',
  padding: '12px 24px',
  marginTop: '8px',
  marginBottom: '24px',
};

const expirationNotice = {
  fontSize: '13px',
  lineHeight: '20px',
  color: '#8898aa',
  margin: '0 0 16px 0',
  padding: '12px 16px',
  backgroundColor: '#f8f9fa',
  borderRadius: '6px',
};

const helpText = {
  fontSize: '12px',
  lineHeight: '18px',
  color: '#8898aa',
  margin: '0',
};

export default UserInvitationEmail;
