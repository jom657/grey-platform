import { getSkills } from '@/actions/agents/skills'
import Link from 'next/link'
import { Plus, Zap, Globe } from 'lucide-react'
import { DeleteSkillButton } from '@/components/agents/DeleteSkillButton'

export default async function SkillsPage() {
  const skills = await getSkills()

  return (
    <div className="p-8 space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white/95">Skills Library</h1>
          <p className="text-sm text-white/40 mt-1">Reusable prompt and HTTP skills that agents can execute</p>
        </div>
        <Link
          href="/agents/skills/new"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.08] border border-white/10 text-sm font-medium text-white/85 hover:bg-white/[0.12] hover:text-white transition-all duration-150 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
        >
          <Plus className="w-4 h-4" /> New Skill
        </Link>
      </div>

      {skills.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-32 text-center">
          <div className="w-14 h-14 rounded-2xl border border-white/08 bg-white/[0.03] flex items-center justify-center mb-4">
            <Zap className="w-6 h-6 text-white/20" />
          </div>
          <p className="text-sm text-white/35">No skills yet.</p>
          <p className="text-xs text-white/20 mt-1">Create your first skill to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {skills.map((skill) => {
            const isPrompt = skill.skillType === 'PROMPT_ONLY'
            const agentCount = (skill as typeof skill & { _count: { agentSkills: number } })._count.agentSkills
            const runCount = (skill as typeof skill & { _count: { runs: number } })._count.runs
            return (
              <div
                key={skill.id}
                className="group relative flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-5 hover:bg-white/[0.04] hover:border-white/[0.11] transition-all duration-200"
              >
                {/* Type badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider ${
                    isPrompt
                      ? 'bg-violet-500/10 text-violet-300/80 border border-violet-500/15'
                      : 'bg-sky-500/10 text-sky-300/80 border border-sky-500/15'
                  }`}>
                    {isPrompt ? <Zap className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
                    {isPrompt ? 'Prompt' : 'HTTP'}
                  </div>
                  {skill.isBuiltIn && (
                    <span className="text-[9px] uppercase tracking-wider text-white/25 border border-white/08 px-1.5 py-0.5 rounded">
                      built-in
                    </span>
                  )}
                </div>

                {/* Name & slug */}
                <div className="flex-1 space-y-1">
                  <h3 className="text-sm font-semibold text-white/90 leading-snug">{skill.displayName}</h3>
                  <p className="text-[11px] text-white/30 font-mono">{skill.name}</p>
                </div>

                {/* Description */}
                <p className="text-xs text-white/45 line-clamp-2 leading-relaxed">{skill.description}</p>

                {/* Footer */}
                <div className="flex items-center justify-between pt-1 mt-auto">
                  <div className="flex gap-3">
                    <span className="text-[11px] text-white/30">{agentCount} agent{agentCount !== 1 ? 's' : ''}</span>
                    <span className="text-[11px] text-white/30">{runCount} run{runCount !== 1 ? 's' : ''}</span>
                  </div>
                  {!skill.isBuiltIn && (
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Link
                        href={`/agents/skills/${skill.id}/edit`}
                        className="px-2.5 py-1 rounded-md text-xs text-white/60 hover:text-white hover:bg-white/[0.06] transition-colors"
                      >
                        Edit
                      </Link>
                      <DeleteSkillButton id={skill.id} />
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
