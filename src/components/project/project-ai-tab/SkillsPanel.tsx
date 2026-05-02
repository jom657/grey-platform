import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { Zap, ArrowRight } from 'lucide-react'

interface Skill {
  id: string
  name: string
  displayName: string
  description: string
  skillType: string
}

interface Props {
  skills: Skill[]
  clientId: string
}

export function SkillsPanel({ skills, clientId }: Props) {
  if (skills.length === 0) {
    return null
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <Zap className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Skills
        </h3>
        <div className="flex-1 h-px bg-border/60" />
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {skills.length} skill{skills.length !== 1 ? 's' : ''}
        </p>
      </div>
      <Card className="!py-0 overflow-hidden">
        <ul className="divide-y divide-border/50">
          {skills.map((skill) => (
            <li key={skill.id} className="px-4 py-3 flex items-start gap-3 hover:bg-muted/30">
              <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20 shrink-0">
                <Zap className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-sm">{skill.displayName}</p>
                <p className="text-[12px] text-muted-foreground line-clamp-2 mt-0.5">
                  {skill.description}
                </p>
              </div>
              <Link
                href={`/agents/clients/${clientId}?runSkill=${skill.id}`}
                className="inline-flex items-center gap-1 text-sm text-primary hover:underline font-medium shrink-0"
              >
                Run
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <p className="text-[11px] text-muted-foreground italic">
        Running a skill opens the run dialog inside the AI Agents tab. Spend is attributed to
        this client.
      </p>
    </section>
  )
}
