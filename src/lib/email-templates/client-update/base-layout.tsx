import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Preview,
  Section,
  Text,
} from '@react-email/components'
import * as React from 'react'
interface Props {
  previewText?: string
  /** Optional second line in the footer; omitted when it is the agency's own name. */
  brandName?: string
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  children: React.ReactNode
}

export function ClientUpdateBaseLayout({
  previewText,
  brandName,
  agencyName,
  agencyLogoUrl,
  agencyPrimaryColor = '#0EA5E9',
  children,
}: Props) {
  return (
    <Html>
      <Head />
      {previewText && <Preview>{previewText}</Preview>}
      <Body style={main}>
        <Container style={container}>
          <Section style={{ ...header, borderBottomColor: agencyPrimaryColor }}>
            {agencyLogoUrl ? (
              <Img src={agencyLogoUrl} alt={agencyName} width={140} style={{ display: 'block' }} />
            ) : (
              <Text style={{ ...logoText, color: agencyPrimaryColor }}>{agencyName}</Text>
            )}
          </Section>
          <Section style={content}>{children}</Section>
          <Hr style={hr} />
          <Section style={footer}>
            <Text style={footerText}>
              {agencyName} · Reply to this email if you have questions.
            </Text>
            {/* Client mail carries only its agency's brand (E2): no "powered by". */}
            {brandName && brandName !== agencyName ? <Text style={footerSmall}>{brandName}</Text> : null}
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

const main = {
  backgroundColor: '#f4f6f8',
  fontFamily: '-apple-system, "Segoe UI", Roboto, sans-serif',
}
const container = {
  backgroundColor: '#ffffff',
  margin: '0 auto',
  maxWidth: '640px',
  padding: '0',
}
const header = { padding: '24px', borderBottom: '3px solid' }
const logoText = { fontSize: '22px', fontWeight: 700, margin: 0 }
const content = { padding: '24px' }
const hr = { borderColor: '#e6ebf1', margin: '0 24px' }
const footer = { padding: '16px 24px 24px' }
const footerText = { color: '#5b6b7a', fontSize: '13px', margin: '0 0 4px 0' }
const footerSmall = { color: '#9aa6b2', fontSize: '11px', margin: 0 }
