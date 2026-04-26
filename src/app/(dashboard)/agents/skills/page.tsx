import { getSkills } from '@/actions/agents/skills'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Plus, Zap } from 'lucide-react'
import { DeleteSkillButton } from '@/components/agents/DeleteSkillButton'

export default async function SkillsPage() {
  const skills = await getSkills()

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Skills Library</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Reusable prompt and HTTP skills that agents can execute
          </p>
        </div>
        <Button asChild>
          <Link href="/agents/skills/new">
            <Plus className="w-4 h-4 mr-2" /> New Skill
          </Link>
        </Button>
      </div>

      {skills.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <Zap className="w-10 h-10 mx-auto mb-3 opacity-20" />
          <p>No skills yet. Create your first skill to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {skills.map((skill) => (
            <Card key={skill.id} className="relative">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-base leading-tight">{skill.displayName}</CardTitle>
                  <Badge
                    variant={skill.skillType === 'PROMPT_ONLY' ? 'secondary' : 'outline'}
                    className="text-[10px] shrink-0"
                  >
                    {skill.skillType === 'PROMPT_ONLY' ? 'Prompt' : 'HTTP'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground font-mono">{skill.name}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground line-clamp-2">{skill.description}</p>
                <div className="flex items-center justify-between">
                  <div className="flex gap-3 text-xs text-muted-foreground">
                    <span>{(skill as typeof skill & { _count: { agentSkills: number } })._count.agentSkills} agents</span>
                    <span>{(skill as typeof skill & { _count: { runs: number } })._count.runs} runs</span>
                  </div>
                  <div className="flex gap-1">
                    {!skill.isBuiltIn && (
                      <>
                        <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                          <Link href={`/agents/skills/${skill.id}/edit`}>Edit</Link>
                        </Button>
                        <DeleteSkillButton id={skill.id} />
                      </>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
