import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

export interface Crumb {
  label: string
  href?: string
}

interface Props {
  crumbs: Crumb[]
}

export function AgentsBreadcrumb({ crumbs }: Props) {
  if (crumbs.length === 0) return null
  return (
    <nav className="flex items-center gap-1 text-xs text-white/30 mb-6">
      {crumbs.map((crumb, i) => {
        const isLast = i === crumbs.length - 1
        return (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="w-3 h-3 text-white/15 shrink-0" />}
            {crumb.href && !isLast ? (
              <Link
                href={crumb.href}
                className="hover:text-white/70 transition-colors truncate max-w-[180px]"
              >
                {crumb.label}
              </Link>
            ) : (
              <span className={isLast ? 'text-white/60 font-medium truncate max-w-[220px]' : ''}>
                {crumb.label}
              </span>
            )}
          </span>
        )
      })}
    </nav>
  )
}
