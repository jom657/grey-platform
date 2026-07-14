import { getSkill, getSkills, type SkillVariable } from '@/actions/agents/skills'
import { listScheduledSkills } from '@/actions/agents/scheduled-skills'
import { getClients } from '@/actions/agents/clients'
import prisma from '@/lib/prisma'
import { SkillBuilder } from '@/components/agents/SkillBuilder'
import { SkillTestRunPanel } from '@/components/agents/SkillTestRunPanel'
import { SkillLiveRunPanel } from '@/components/agents/SkillLiveRunPanel'
import { SkillSchedulesPanel } from '@/components/agents/SkillSchedulesPanel'
import { SkillRunsPanel } from '@/components/agents/SkillRunsPanel'
import { SkillEditTabs } from '@/components/agents/SkillEditTabs'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Zap, Sparkles } from 'lucide-react'
import { notFound } from 'next/navigation'

export default async function EditSkillPage({
  params,
}: {
  params: Promise<{ skillId: string }>
}) {
  const { skillId } = await params
  const [skill, allSkills, schedules, clients, runsCount] = await Promise.all([
    getSkill(skillId),
    getSkills(),
    listScheduledSkills(skillId),
    getClients(),
    prisma.skillRun.count({ where: { skillId, conversationId: null } }),
  ])
  if (!skill) notFound()
  const availableSkills = allSkills.map((s) => ({
    id: s.id,
    name: s.name,
    displayName: s.displayName,
    skillType: s.skillType,
    inputSchema: s.inputSchema,
  }))

  const sampleInput =
    skill.sampleInput && typeof skill.sampleInput === 'object' && !Array.isArray(skill.sampleInput)
      ? (skill.sampleInput as Record<string, unknown>)
      : undefined
  const inputSchemaArr = Array.isArray(skill.inputSchema)
    ? (skill.inputSchema as unknown as SkillVariable[])
    : []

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
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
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

      <SkillEditTabs
        runsCount={runsCount}
        schedulesCount={schedules.length}
        configure={<SkillBuilder skill={skill} availableSkills={availableSkills} />}
        testRun={
          skill.skillType === 'CLAUDE_CODE' ? (
            <SkillLiveRunPanel skillId={skill.id} inputSchema={inputSchemaArr} />
          ) : (
            <SkillTestRunPanel
              skillId={skill.id}
              schema={inputSchemaArr}
              initialValues={sampleInput}
            />
          )
        }
        schedule={
          <SkillSchedulesPanel
            skillId={skill.id}
            schema={inputSchemaArr}
            schedules={schedules}
            clients={clients.map((c) => ({ id: c.id, name: c.name }))}
            savedSampleInput={sampleInput}
          />
        }
        runs={<SkillRunsPanel skillId={skill.id} />}
      />
    </div>
  )
}
