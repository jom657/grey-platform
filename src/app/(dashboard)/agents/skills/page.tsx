import { getSkills } from '@/actions/agents/skills'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Plus, Zap, Globe, Sparkles } from 'lucide-react'
import { DeleteSkillButton } from '@/components/agents/DeleteSkillButton'

export default async function SkillsPage() {
  const skills = await getSkills()

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Zap className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Library</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Skills Library
            </h1>
            <p className="text-sm text-muted-foreground">
              Reusable prompt and HTTP skills your agents can execute on demand.
            </p>
          </div>
        </div>
        <Button asChild size="sm" className="gap-1.5 rounded-lg">
          <Link href="/agents/skills/new">
            <Plus className="h-4 w-4" />
            New Skill
          </Link>
        </Button>
      </div>

      {skills.length === 0 ? (
        <Card className="!py-0">
          <div className="flex flex-col items-center justify-center text-center py-20 px-6">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 mb-4 ring-1 ring-inset ring-primary/20">
              <Zap className="h-6 w-6 text-primary" strokeWidth={2} />
            </div>
            <p className="text-base font-semibold text-foreground">No skills yet</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              Create your first skill — a reusable prompt or HTTP action that any agent can run.
            </p>
            <Button asChild size="sm" className="gap-1.5 rounded-lg mt-5">
              <Link href="/agents/skills/new">
                <Plus className="h-4 w-4" />
                Create Skill
              </Link>
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
          {skills.map((skill) => {
            const isPrompt = skill.skillType === 'PROMPT_ONLY'
            const agentCount = (skill as typeof skill & { _count: { agentSkills: number } })._count.agentSkills
            const runCount = (skill as typeof skill & { _count: { runs: number } })._count.runs

            const typeChip = isPrompt
              ? 'text-primary bg-primary/12 ring-primary/20'
              : 'text-accent bg-accent/12 ring-accent/20'
            const glowClass = isPrompt ? 'bg-primary/15' : 'bg-accent/15'

            return (
              <Card
                key={skill.id}
                className="group relative overflow-hidden !py-0 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md"
              >
                <div className={`pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full blur-3xl opacity-50 transition-opacity group-hover:opacity-80 ${glowClass}`} />

                <div className="relative flex h-full flex-col gap-3 p-5">
                  {/* Type badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider ring-1 ring-inset ${typeChip}`}>
                      {isPrompt ? <Zap className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                      {isPrompt ? 'Prompt' : 'HTTP'}
                    </div>
                    {skill.isBuiltIn && (
                      <span className="text-[9px] uppercase tracking-wider text-muted-foreground border border-border/70 px-1.5 py-0.5 rounded-md">
                        built-in
                      </span>
                    )}
                  </div>

                  {/* Name & slug */}
                  <Link
                    href={`/agents/skills/${skill.id}/edit`}
                    className="flex-1 space-y-1 hover:text-primary transition-colors"
                  >
                    <h3 className="text-[14px] font-semibold leading-snug tracking-tight">{skill.displayName}</h3>
                    <p className="text-[11px] text-muted-foreground/80 font-mono">{skill.name}</p>
                  </Link>

                  {/* Description */}
                  <p className="text-[12px] text-muted-foreground line-clamp-2 leading-relaxed">{skill.description}</p>

                  {/* Footer */}
                  <div className="flex items-center justify-between pt-1 mt-auto border-t border-border/60 -mx-5 px-5 pt-3">
                    <div className="flex gap-3">
                      <span className="text-[11px] text-muted-foreground">{agentCount} agent{agentCount !== 1 ? 's' : ''}</span>
                      <span className="text-[11px] text-muted-foreground">{runCount} run{runCount !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Link
                        href={`/agents/skills/${skill.id}/edit`}
                        className="px-2.5 py-1 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                      >
                        Edit
                      </Link>
                      {!skill.isBuiltIn && <DeleteSkillButton id={skill.id} />}
                    </div>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
