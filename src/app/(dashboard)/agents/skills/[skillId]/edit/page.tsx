import { getSkill } from '@/actions/agents/skills'
import { SkillBuilder } from '@/components/agents/SkillBuilder'
import { notFound } from 'next/navigation'

export default async function EditSkillPage({
  params,
}: {
  params: Promise<{ skillId: string }>
}) {
  const { skillId } = await params
  const skill = await getSkill(skillId)
  if (!skill) notFound()

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Edit Skill — {skill.displayName}</h1>
      <SkillBuilder skill={skill} />
    </div>
  )
}
