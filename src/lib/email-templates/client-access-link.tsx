import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

// "{agency} needs a few accesses": the client access page link (spec "Email link"). Client-facing:
// only the agency's name and logo, never a platform name.
export interface ClientAccessLinkEmailProps {
  recipientName?: string | null;
  businessName: string;
  accessUrl: string;
  agencyName: string;
  logoUrl?: string | null;
  /** The services this client is asked for, in page order (e.g. "Google Business Profile"). */
  services?: string[];
}

/** "your A, B and C"; a generic phrase when none are given. */
function serviceList(services: string[] | undefined): string {
  const list = (services ?? []).filter(Boolean);
  if (!list.length) return 'a few of your accounts';
  if (list.length === 1) return `your ${list[0]}`;
  return `your ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function ClientAccessLinkEmail({ recipientName, businessName, accessUrl, agencyName, logoUrl, services }: ClientAccessLinkEmailProps) {
  return (
    <BaseLayout previewText={`${agencyName} needs a few accesses to start on your account`} brandName={agencyName} logoUrl={logoUrl}>
      <Text style={greeting}>Hi {recipientName || 'there'},</Text>
      <Text style={paragraph}>
        To start work on <strong>{businessName}</strong>, <strong>{agencyName}</strong> needs access to{' '}
        {serviceList(services)}.
      </Text>
      <Text style={paragraph}>
        The page below lists each one with the exact steps. Most take a minute or two, and each row ticks itself
        off once the access comes through. You can come back to the same link any time.
      </Text>
      <Button href={accessUrl} style={button}>
        Open your access page
      </Button>
      <Text style={small}>
        Or copy this link into your browser: <br />
        {accessUrl}
      </Text>
      <Text style={paragraph}>Questions? Just reply to this email.</Text>
      <Text style={signoff}>
        Thanks,
        <br />
        The {agencyName} team
      </Text>
    </BaseLayout>
  );
}

const greeting = { fontSize: '16px', lineHeight: '24px', color: '#0f172a', margin: '0 0 16px' };
const paragraph = { fontSize: '14px', lineHeight: '22px', color: '#475569', margin: '0 0 16px' };
const small = { fontSize: '12px', lineHeight: '18px', color: '#94a3b8', margin: '0 0 16px', wordBreak: 'break-all' as const };
const signoff = { fontSize: '14px', lineHeight: '22px', color: '#475569', margin: '0 0 8px' };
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
