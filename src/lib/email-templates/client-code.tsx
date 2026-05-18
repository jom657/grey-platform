import { Section, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';

export interface ClientCodeEmailProps {
  code: string;
  expiresInMinutes: number;
}

export function ClientCodeEmail({ code, expiresInMinutes }: ClientCodeEmailProps) {
  return (
    <BaseLayout previewText={`Your sign-in code: ${code}`}>
      <Text style={greeting}>Your sign-in code</Text>
      <Text style={paragraph}>
        Use the code below to sign in to your client portal. It expires in {expiresInMinutes} minutes.
      </Text>
      <Section style={codeBlock}>
        <Text style={codeText}>{code}</Text>
      </Section>
      <Text style={helpText}>
        If you didn&apos;t request this, you can safely ignore this email.
      </Text>
    </BaseLayout>
  );
}

const greeting = {
  fontSize: '18px',
  fontWeight: '600',
  color: '#0f172a',
  margin: '0 0 12px',
};

const paragraph = {
  fontSize: '14px',
  lineHeight: '22px',
  color: '#475569',
  margin: '0 0 24px',
};

const codeBlock = {
  textAlign: 'center' as const,
  padding: '20px 0',
};

const codeText = {
  fontSize: '34px',
  letterSpacing: '0.4em',
  fontWeight: 700,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  color: '#0f172a',
  margin: 0,
};

const helpText = {
  fontSize: '12px',
  lineHeight: '18px',
  color: '#94a3b8',
  margin: '24px 0 0',
};
