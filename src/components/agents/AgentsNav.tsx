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
    <nav className="border-b border-white/[0.06] bg-black/20 backdrop-blur-sm px-6">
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
                  ? 'bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-white/45 hover:text-white/80 hover:bg-white/[0.04]'
              )}
            >
              <Icon className={cn('w-3.5 h-3.5', isActive ? 'text-white/80' : 'text-white/30')} />
              {link.label}
              {isActive && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-4 h-px bg-white/40 rounded-full" />
              )}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
