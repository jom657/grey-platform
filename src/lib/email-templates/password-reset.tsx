import { Button, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout } from './base-layout';
import { getPlatformBrand } from '@/lib/platform/brand';

export interface PasswordResetEmailProps {
  resetUrl: string;
  expiresInMinutes?: number;
  /** Defaults to the platform brand (passwords are team logins; clients sign in with a code). */
  brandName?: string;
}

export function PasswordResetEmail({
  resetUrl,
  expiresInMinutes = 60,
  brandName,
}: PasswordResetEmailProps) {
  const name = brandName ?? getPlatformBrand().name;
  return (
    <BaseLayout previewText={`Reset your ${name} password`} brandName={name}>
      <Text style={greeting}>Password Reset Request</Text>
      <Text style={paragraph}>
        We received a request to reset your password. Click the button below to choose a new password.
        This link will expire in <strong>{expiresInMinutes} minutes</strong>.
      </Text>
      <Button href={resetUrl} style={button}>
        Reset Password
      </Button>
      <Text style={note}>
        If you did not request a password reset, you can safely ignore this email. Your password will not change.
      </Text>
    </BaseLayout>
  );
}

const greeting = {
  fontSize: '20px',
  fontWeight: '600',
  color: '#1a1a1a',
  margin: '0 0 16px 0',
};

const paragraph = {
  fontSize: '14px',
  lineHeight: '24px',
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

const note = {
  fontSize: '12px',
  lineHeight: '20px',
  color: '#8898aa',
  margin: '24px 0 0 0',
};

export default PasswordResetEmail;
