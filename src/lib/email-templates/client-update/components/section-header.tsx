import { Text } from '@react-email/components'
import * as React from 'react'

export function SectionHeader({ icon, label }: { icon: string; label: string }) {
  return (
    <Text style={style}>
      {icon} {label}
    </Text>
  )
}

const style = {
  fontSize: '15px',
  fontWeight: 700,
  margin: '24px 0 8px 0',
  color: '#1f2a37',
}
