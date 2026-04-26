'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const links = [
  { label: 'Clients', href: '/agents' },
  { label: 'Skills', href: '/agents/skills' },
  { label: 'Tasks', href: '/agents/tasks' },
  { label: 'API Keys', href: '/agents/settings/api-keys' },
  { label: '? Help', href: '/agents/help' },
]

export function AgentsNav() {
  const pathname = usePathname()

  return (
    <nav className="border-b px-6">
      <div className="flex gap-1 -mb-px">
        {links.map((link) => {
          const isActive =
            link.href === '/agents'
              ? pathname === '/agents'
              : pathname.startsWith(link.href)

          return (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                'px-3 py-3 text-sm font-medium border-b-2 transition-colors',
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {link.label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
