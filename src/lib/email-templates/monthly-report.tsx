import { Button, Section, Text } from '@react-email/components';
import * as React from 'react';
import { BaseLayout, withEmailBrand } from './base-layout';
import { monthLabel } from '@/components/client-report/format';

export interface MonthlyReportEmailProps {
  /** The agency's brand (never the platform's). */
  brand: { name: string; logoUrl: string | null };
  /** "2026-11" */
  month: string;
  verdict: string;
  /** The numbers the agency chose to show. */
  headline: { label: string; value: number; prev: number | null }[];
  /** A few lines of work done (titles only). */
  work: string[];
  url: string;
  /** The report covers one whole calendar month (default). False: a custom period. */
  wholeMonth?: boolean;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const before = (wholeMonth: boolean | undefined) => (wholeMonth === false ? 'the period before' : 'the month before');

export function MonthlyReportEmail({ brand, month, verdict, headline, work, url, wholeMonth }: MonthlyReportEmailProps) {
  const label = monthLabel(month);
  return withEmailBrand(
    <BaseLayout previewText={`Your ${label} report is ready`} brandName={brand.name} logoUrl={brand.logoUrl}>
      <Text style={greeting}>Your {label} report is ready</Text>
      {verdict && <Text style={paragraph}>{verdict}</Text>}
      {headline.length > 0 && (
        <Section style={stats}>
          {headline.map((h) => (
            <Text key={h.label} style={stat}>
              <strong>{h.label}:</strong> {fmt(h.value)}
              {h.prev !== null ? ` (${fmt(h.prev)} ${before(wholeMonth)})` : ''}
            </Text>
          ))}
        </Section>
      )}
      {work.length > 0 && (
        <Section>
          <Text style={sectionLabel}>What we did</Text>
          {work.map((w, i) => (
            <Text key={i} style={workLine}>
              {w}
            </Text>
          ))}
        </Section>
      )}
      <Button href={url} style={button}>
        See your report
      </Button>
      <Text style={helpText}>Questions? Just reply to this email.</Text>
    </BaseLayout>,
    brand,
  );
}

/** Plain-text twin of the email. */
export function monthlyReportText({ brand, month, verdict, headline, work, url, wholeMonth }: MonthlyReportEmailProps): string {
  const lines = [`Your ${monthLabel(month)} report from ${brand.name}`, ''];
  if (verdict) lines.push(verdict, '');
  for (const h of headline) lines.push(`${h.label}: ${fmt(h.value)}${h.prev !== null ? ` (${fmt(h.prev)} ${before(wholeMonth)})` : ''}`);
  if (headline.length) lines.push('');
  if (work.length) lines.push('What we did:', ...work.map((w) => `- ${w}`), '');
  lines.push(`See your report: ${url}`, '', 'Questions? Just reply to this email.');
  return lines.join('\n');
}

const greeting = { fontSize: '18px', lineHeight: '26px', fontWeight: 600, color: '#0f172a', margin: '0 0 16px' };
const paragraph = { fontSize: '14px', lineHeight: '22px', color: '#475569', margin: '0 0 16px' };
const stats = { margin: '0 0 16px' };
const stat = { fontSize: '14px', lineHeight: '22px', color: '#0f172a', margin: '0 0 4px' };
const sectionLabel = { fontSize: '12px', lineHeight: '16px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' as const, color: '#475569', margin: '16px 0 8px' };
const workLine = { fontSize: '13px', lineHeight: '20px', color: '#64748b', margin: '0 0 4px' };
const button = { backgroundColor: '#0ea5e9', color: '#ffffff', padding: '12px 22px', borderRadius: '8px', textDecoration: 'none', fontWeight: 600, fontSize: '14px', display: 'inline-block', margin: '16px 0' };
const helpText = { fontSize: '12px', lineHeight: '18px', color: '#94a3b8', margin: '8px 0 0' };
