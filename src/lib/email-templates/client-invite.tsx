import { Button, Section, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ClientInviteEmailProps {
  recipientName?: string;
  projectName: string;
  portalUrl: string;
  agencyName: string;
  /** Portal name shown to the client: the agency's brand (E2). Defaults to agencyName. */
  brandName?: string;
  /** The agency's logo, when it has one. */
  logoUrl?: string | null;
}

const features: { title: string; body: string }[] = [
  {
    title: 'See your results, live',
    body: 'A real-time performance dashboard brings your ad spend, leads, calls, search rankings, and website traffic into one clear view, with an at-a-glance health score so you always know where things stand.',
  },
  {
    title: 'Track progress in real time',
    body: 'See exactly what the team is working on and how your project is moving forward, so you never have to wait for a status update.',
  },
  {
    title: 'Follow every task',
    body: 'Watch tasks move from idea to done, with the details and context behind each one.',
  },
  {
    title: 'Send requests directly',
    body: 'Have a new idea, a question, or something to change? Submit a request from inside the portal and it lands straight with your team.',
  },
  {
    title: 'Stay in the loop',
    body: 'Get progress updates and important notes in one organized place, on your schedule.',
  },
];

export function ClientInviteEmail({
  recipientName,
  projectName,
  portalUrl,
  agencyName,
  brandName,
  logoUrl,
}: ClientInviteEmailProps) {
  const portalName = brandName ?? agencyName;
  return (
    <BaseLayout
      previewText={`Welcome to ${agencyName}, your client portal is ready`}
      brandName={portalName}
      logoUrl={logoUrl}
    >
      <Text style={greeting}>Welcome aboard, {recipientName || 'there'} 👋</Text>
      <Text style={paragraph}>
        We&apos;re delighted to have you working with <strong>{agencyName}</strong>. To
        keep everything in one place, we&apos;ve set up your private client portal for{' '}
        <strong>{projectName}</strong>.
      </Text>
      <Text style={paragraph}>
        Your portal is where your project lives. Instead of chasing email threads and
        spreadsheets, you get a single, always-up-to-date view of the work we&apos;re
        doing for you, plus a direct line to the team.
      </Text>

      <Text style={sectionLabel}>Here&apos;s what you can do</Text>
      <Section style={featureList}>
        {features.map((feature) => (
          <Section key={feature.title} style={featureRow}>
            <Text style={featureTitle}>{feature.title}</Text>
            <Text style={featureBody}>{feature.body}</Text>
          </Section>
        ))}
      </Section>

      <Text style={paragraph}>
        Signing in is simple and secure. There&apos;s no password to remember. Just
        enter your email and we&apos;ll send you a 6-digit code to log in.
      </Text>
      <Button href={portalUrl} style={button}>
        Open your portal
      </Button>

      <Text style={paragraph}>
        Have a question or need a hand getting started? Just reply to this email and
        we&apos;ll be happy to help.
      </Text>
      <Text style={signoff}>
        Warm regards,
        <br />
        The {agencyName} team
      </Text>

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

const sectionLabel = {
  fontSize: '12px',
  lineHeight: '16px',
  fontWeight: 700,
  letterSpacing: '0.06em',
  textTransform: 'uppercase' as const,
  color: '#6366f1',
  margin: '24px 0 12px',
};

const featureList = {
  margin: '0 0 8px',
};

const featureRow = {
  borderLeft: '3px solid #e0e7ff',
  padding: '2px 0 2px 14px',
  margin: '0 0 14px',
};

const featureTitle = {
  fontSize: '14px',
  lineHeight: '20px',
  fontWeight: 600,
  color: '#0f172a',
  margin: '0 0 3px',
};

const featureBody = {
  fontSize: '13px',
  lineHeight: '20px',
  color: '#64748b',
  margin: '0',
};

const signoff = {
  fontSize: '14px',
  lineHeight: '22px',
  color: '#475569',
  margin: '0 0 8px',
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
