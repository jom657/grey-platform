import { notFound, redirect } from "next/navigation";
import { rejectIfClient } from "@/lib/role-guards";
import { getVideoProject } from "@/actions/video-editor";
import { VideoProjectView } from "@/components/tools/video/VideoProjectView";

export const dynamic = "force-dynamic";

export default async function VideoProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const s = await rejectIfClient();
  if (!s.ok) redirect("/dashboard");
  const { projectId } = await params;
  const r = await getVideoProject(projectId);
  if (!r.ok) notFound();
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <VideoProjectView initial={r.project} usage={r.usage} canManage={r.canManage} />
    </div>
  );
}
