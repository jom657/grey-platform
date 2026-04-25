'use client'

import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { ClientWithStats } from '@/types/agents'

interface Props {
  client: ClientWithStats
}

export function ClientCard({ client }: Props) {
  return (
    <Link href={`/agents/clients/${client.id}`}>
      <Card className="hover:shadow-md transition-shadow cursor-pointer">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            {client.primaryColor && (
              <div
                className="w-4 h-4 rounded-full border"
                style={{ backgroundColor: client.primaryColor }}
              />
            )}
            <CardTitle className="text-base">{client.name}</CardTitle>
          </div>
          {client.slogan && (
            <p className="text-sm text-muted-foreground">{client.slogan}</p>
          )}
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">{client._count.agents} agents</Badge>
            <Badge variant="secondary">{client._count.documents} docs</Badge>
            <Badge variant="secondary">{client._count.conversations} convos</Badge>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}
