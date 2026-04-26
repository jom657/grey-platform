import { SkillBuilder } from '@/components/agents/SkillBuilder'

export default function NewSkillPage() {
  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">New Skill</h1>
      <SkillBuilder />
    </div>
  )
}
