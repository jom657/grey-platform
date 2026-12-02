import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import * as React from 'react';
import { getPlatformBrand } from '@/lib/platform/brand';

interface BaseLayoutProps {
  previewText?: string;
  unsubscribeUrl?: string;
  /** Name in the header and footer. Defaults to the platform brand (team mail); client mail passes its agency's brand (E2). */
  brandName?: string;
  /** The agency's logo, shown in the header instead of the name when set. */
  logoUrl?: string | null;
  children: React.ReactNode;
}

export function BaseLayout({
  previewText,
  unsubscribeUrl,
  brandName,
  logoUrl,
  children,
}: BaseLayoutProps) {
  const name = brandName ?? getPlatformBrand().name;
  return (
    <Html>
      <Head />
      {previewText && <Preview>{previewText}</Preview>}
      <Body style={main}>
        <Container style={container}>
          {/* Header */}
          <Section style={header}>
            {logoUrl ? (
              <Img src={logoUrl} alt={name} width={140} style={{ display: 'block' }} />
            ) : (
              <Text style={logo}>{name}</Text>
            )}
          </Section>

          {/* Content */}
          <Section style={content}>
            {children}
          </Section>

          {/* Footer */}
          <Hr style={hr} />
          <Section style={footer}>
            <Text style={footerText}>
              This email was sent by {name}.
            </Text>
            {unsubscribeUrl && (
              <Text style={footerText}>
                <Link href={unsubscribeUrl} style={link}>
                  Unsubscribe from these notifications
                </Link>
              </Text>
            )}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

// Styles
const main = {
  backgroundColor: '#f6f9fc',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Ubuntu, sans-serif',
};

const container = {
  backgroundColor: '#ffffff',
  margin: '0 auto',
  padding: '20px 0 48px',
  marginBottom: '64px',
  maxWidth: '600px',
};

const header = {
  padding: '24px',
  borderBottom: '1px solid #e6ebf1',
};

const logo = {
  fontSize: '24px',
  fontWeight: '700',
  color: '#6366f1',
  margin: '0',
};

const content = {
  padding: '24px',
};

const hr = {
  borderColor: '#e6ebf1',
  margin: '20px 0',
};

const footer = {
  padding: '0 24px',
};

const footerText = {
  color: '#8898aa',
  fontSize: '12px',
  lineHeight: '16px',
  margin: '0 0 8px 0',
};

const link = {
  color: '#6366f1',
  textDecoration: 'underline',
};

/**
 * Puts an agency's brand on a template whose root is BaseLayout (every template
 * in this folder): header name or logo, and the footer. Null → unchanged (team
 * mail keeps the platform brand). Used for client mail (E2).
 */
export function withEmailBrand(
  el: React.ReactElement,
  brand: { name: string; logoUrl: string | null } | null | undefined,
): React.ReactElement {
  if (!brand || el.type !== BaseLayout) return el;
  return React.cloneElement(el as React.ReactElement<BaseLayoutProps>, { brandName: brand.name, logoUrl: brand.logoUrl });
}

export default BaseLayout;
