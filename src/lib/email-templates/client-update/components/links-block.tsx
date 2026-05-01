import { Button, Section } from '@react-email/components'
import * as React from 'react'

export function LinksBlock({
  links,
  color,
}: {
  links: { label: string; url: string }[]
  color: string
}) {
  if (!links.length) return null
  return (
    <Section style={{ margin: '20px 0' }}>
      {links.map((l, i) => (
        <Button
          key={i}
          href={l.url}
          style={{
            backgroundColor: color,
            color: '#fff',
            padding: '10px 18px',
            borderRadius: '6px',
            textDecoration: 'none',
            fontSize: '14px',
            fontWeight: 600,
            display: 'block',
            textAlign: 'center',
            margin: '6px 0',
          }}
        >
          {l.label}
        </Button>
      ))}
    </Section>
  )
}
