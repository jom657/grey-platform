'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { Bot, Zap, ListTodo, KeyRound, HelpCircle, Globe } from 'lucide-react'

const links = [
  { label: 'Clients', href: '/agents', icon: Bot },
  { label: 'Global Agents', href: '/agents/global', icon: Globe },
  { label: 'Skills', href: '/agents/skills', icon: Zap },
  { label: 'Tasks', href: '/agents/tasks', icon: ListTodo },
  { label: 'API Keys', href: '/agents/settings/api-keys', icon: KeyRound },
  { label: 'Help', href: '/agents/help', icon: HelpCircle },
]

export function AgentsNav() {
  const pathname = usePathname()

  return (
    <nav className="border-b border-border/60 bg-background/40 backdrop-blur-sm px-6">
      <div className="flex items-center gap-0.5 h-12">
        {links.map((link) => {
          const Icon = link.icon
          const isActive =
            link.href === '/agents'
              ? pathname === '/agents'
              : pathname.startsWith(link.href)

          return (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                'relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-sm font-medium transition-all duration-150',
                isActive
                  ? 'bg-primary/12 text-primary ring-1 ring-inset ring-primary/20'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <Icon className={cn('w-3.5 h-3.5', isActive ? 'text-primary' : 'text-muted-foreground/70')} />
              {link.label}
              {isActive && (
                <span className="absolute -bottom-px left-1/2 -translate-x-1/2 w-6 h-px bg-primary rounded-full" />
              )}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
