import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface AgencyInviteEmailProps {
  recipientName?: string;
  /** The agency's brand name (never the platform's or ours). */
  agencyName: string;
  /** The agency's logo, when it has one. */
  logoUrl?: string | null;
  joinUrl: string;
  expiresInDays: number;
}

/** Invites a person to an agency's team. Sent from the platform's grey sender; the brand is the agency's. */
export function AgencyInviteEmail({ recipientName, agencyName, logoUrl, joinUrl, expiresInDays }: AgencyInviteEmailProps) {
  return (
    <BaseLayout previewText={`You're invited to join ${agencyName}`} brandName={agencyName} logoUrl={logoUrl}>
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        You&apos;ve been invited to join the {agencyName} team. Use the button below to get started.
      </Text>
      <Button href={joinUrl} style={button}>
        Join {agencyName}
      </Button>
      <Text style={paragraph}>
        This link works once and expires in {expiresInDays} {expiresInDays === 1 ? 'day' : 'days'}.
      </Text>
      <Text style={helpText}>If you didn&apos;t expect this invitation, you can safely ignore this email.</Text>
    </BaseLayout>
  );
}

const greeting = { fontSize: '16px', lineHeight: '24px', color: '#1a1a1a', margin: '0 0 16px 0' };
const paragraph = { fontSize: '14px', lineHeight: '24px', color: '#525f7f', margin: '0 0 16px 0' };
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
  margin: '8px 0 24px',
};
const helpText = { fontSize: '12px', lineHeight: '18px', color: '#94a3b8', margin: '24px 0 0' };
