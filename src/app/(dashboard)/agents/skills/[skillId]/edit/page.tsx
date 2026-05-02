import { getSkill, getSkills, type SkillVariable } from '@/actions/agents/skills'
import { listScheduledSkills } from '@/actions/agents/scheduled-skills'
import { getClients } from '@/actions/agents/clients'
import { SkillBuilder } from '@/components/agents/SkillBuilder'
import { SkillTestRunPanel } from '@/components/agents/SkillTestRunPanel'
import { SkillSchedulesPanel } from '@/components/agents/SkillSchedulesPanel'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Zap, Sparkles, Play, Clock } from 'lucide-react'
import { notFound } from 'next/navigation'

export default async function EditSkillPage({
  params,
}: {
  params: Promise<{ skillId: string }>
}) {
  const { skillId } = await params
  const [skill, allSkills, schedules, clients] = await Promise.all([
    getSkill(skillId),
    getSkills(),
    listScheduledSkills(skillId),
    getClients(),
  ])
  if (!skill) notFound()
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
          { label: skill.displayName, href: `/agents/skills` },
          { label: 'Edit' },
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
            Edit Skill — {skill.displayName}
          </h1>
          <p className="text-sm text-muted-foreground font-mono">
            {skill.name}
          </p>
        </div>
      </div>

      <SkillBuilder skill={skill} availableSkills={availableSkills} />

      <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground pt-4">
        <Play className="h-3.5 w-3.5 text-primary" />
        <span>Try it</span>
        <div className="flex-1 h-px bg-border/60" />
      </div>

      <SkillTestRunPanel
        skillId={skill.id}
        schema={
          Array.isArray(skill.inputSchema)
            ? (skill.inputSchema as unknown as SkillVariable[])
            : []
        }
        initialValues={
          skill.sampleInput && typeof skill.sampleInput === 'object' && !Array.isArray(skill.sampleInput)
            ? (skill.sampleInput as Record<string, unknown>)
            : undefined
        }
      />

      <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-muted-foreground pt-4">
        <Clock className="h-3.5 w-3.5 text-primary" />
        <span>Schedule</span>
        <div className="flex-1 h-px bg-border/60" />
      </div>

      <SkillSchedulesPanel
        skillId={skill.id}
        schema={
          Array.isArray(skill.inputSchema)
            ? (skill.inputSchema as unknown as SkillVariable[])
            : []
        }
        schedules={schedules}
        clients={clients.map((c) => ({ id: c.id, name: c.name }))}
        savedSampleInput={
          skill.sampleInput && typeof skill.sampleInput === 'object' && !Array.isArray(skill.sampleInput)
            ? (skill.sampleInput as Record<string, unknown>)
            : undefined
        }
      />
    </div>
  )
}
