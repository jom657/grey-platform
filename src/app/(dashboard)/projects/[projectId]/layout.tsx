import { FloatingProjectAi } from '@/components/project/project-chat/FloatingProjectAi'

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return (
    <>
      {children}
      <FloatingProjectAi projectId={projectId} />
    </>
  )
}
