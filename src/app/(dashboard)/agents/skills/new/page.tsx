import { SkillBuilder } from '@/components/agents/SkillBuilder'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Zap, Sparkles } from 'lucide-react'
import { getSkills } from '@/actions/agents/skills'

export default async function NewSkillPage() {
  const allSkills = await getSkills()
  const availableSkills = allSkills.map((s) => ({
    id: s.id,
    name: s.name,
    displayName: s.displayName,
    skillType: s.skillType,
    inputSchema: s.inputSchema,
  }))
  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Skills', href: '/agents/skills' },
          { label: 'New Skill' },
        ]}
      />

      {/* Header */}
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
            New Skill
          </h1>
          <p className="text-sm text-muted-foreground">
            Create a reusable prompt or HTTP action that can be attached to any agent.
          </p>
        </div>
      </div>

      <SkillBuilder availableSkills={availableSkills} />
    </div>
  )
}
