'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Plus, Trash2, Zap } from 'lucide-react'
import { attachSkill, detachSkill, runSkill } from '@/actions/agents/skills'
import type { Skill } from '@/types/agents'

interface AgentSkillRow {
  id: string
  skillId: string
  enabled: boolean
  skill: Skill
}

interface Props {
  agentId: string
  clientId: string
  attachedSkills: AgentSkillRow[]
  allSkills: Skill[]
}

export function AgentSkillsManager({ agentId, clientId, attachedSkills, allSkills }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [runningId, setRunningId] = useState<string | null>(null)

  const attachedIds = new Set(attachedSkills.map((s) => s.skillId))
  const available = allSkills.filter((s) => !attachedIds.has(s.id))

  const handleAttach = (skillId: string) => {
    startTransition(async () => {
      await attachSkill(agentId, skillId)
      router.refresh()
    })
  }

  const handleDetach = (skillId: string) => {
    startTransition(async () => {
      await detachSkill(agentId, skillId)
      router.refresh()
    })
  }

  const handleRun = async (skillId: string) => {
    setRunningId(skillId)
    try {
      const result = await runSkill({ skillId, clientId, agentId, input: {} })
      toast.success(`Skill queued — run ID: ${result.skillRunId.slice(0, 8)}…`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to run skill')
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Attached skills */}
      {attachedSkills.length === 0 ? (
        <p className="text-sm text-muted-foreground">No skills attached. Add from the list below.</p>
      ) : (
        <div className="space-y-2">
          {attachedSkills.map((as) => (
            <div key={as.id} className="flex items-center gap-2 p-2.5 border rounded-lg">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{as.skill.displayName}</p>
                <p className="text-xs text-muted-foreground truncate">{as.skill.description}</p>
              </div>
              <Badge variant="secondary" className="text-[10px] shrink-0">
                {as.skill.skillType === 'PROMPT_ONLY' ? 'Prompt' : 'HTTP'}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                title="Test run (empty input)"
                onClick={() => handleRun(as.skillId)}
                disabled={runningId === as.skillId}
              >
                <Zap className="w-3.5 h-3.5 text-amber-500" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-destructive shrink-0"
                onClick={() => handleDetach(as.skillId)}
                disabled={isPending}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Available to attach */}
      {available.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">Available skills</p>
          <div className="space-y-1.5">
            {available.map((skill) => (
              <div
                key={skill.id}
                className="flex items-center gap-2 p-2 border rounded-lg border-dashed opacity-70 hover:opacity-100 transition-opacity"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{skill.displayName}</p>
                  <p className="text-xs text-muted-foreground truncate">{skill.description}</p>
                </div>
                <Badge variant="outline" className="text-[10px] shrink-0">
                  {skill.skillType === 'PROMPT_ONLY' ? 'Prompt' : 'HTTP'}
                </Badge>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => handleAttach(skill.id)}
                  disabled={isPending}
                >
                  <Plus className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {available.length === 0 && attachedSkills.length > 0 && (
        <p className="text-xs text-muted-foreground">All available skills are already attached.</p>
      )}
    </div>
  )
}
