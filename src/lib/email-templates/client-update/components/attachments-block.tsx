import { Img, Link, Section, Text } from '@react-email/components'
import * as React from 'react'

export interface AttachmentItem {
  id: string
  filename: string
  mimeType: string
  size: number
  url: string
}

export function AttachmentsBlock({ items }: { items: AttachmentItem[] }) {
  if (!items.length) return null
  const images = items.filter((a) => a.mimeType.startsWith('image/'))
  const others = items.filter((a) => !a.mimeType.startsWith('image/'))
  return (
    <Section style={{ margin: '20px 0' }}>
      {images.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {images.map((a) => (
            <Link key={a.id} href={a.url}>
              <Img
                src={a.url}
                alt={a.filename}
                width={280}
                style={{ borderRadius: '6px', border: '1px solid #e6ebf1' }}
              />
            </Link>
          ))}
        </div>
      )}
      {others.map((a) => (
        <div key={a.id} style={{ margin: '6px 0' }}>
          <Text style={{ margin: 0, fontSize: '13px' }}>
            📎{' '}
            <Link href={a.url} style={{ color: '#0EA5E9' }}>
              {a.filename}
            </Link>
            <span style={{ color: '#9aa6b2' }}> ({(a.size / 1024).toFixed(0)} KB)</span>
          </Text>
        </div>
      ))}
    </Section>
  )
}
