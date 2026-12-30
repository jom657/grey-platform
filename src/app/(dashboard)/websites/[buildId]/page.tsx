import { notFound } from "next/navigation";
import { websiteUser } from "@/lib/websites/access";
import { loadBuildView } from "@/lib/websites/read";
import { BuildChat } from "@/components/websites/BuildChat";

export const dynamic = "force-dynamic";

// One website build: its chat, stage, staging site and files. Our team only, checked before anything is read.
export default async function BuildPage({ params }: { params: Promise<{ buildId: string }> }) {
  if (!(await websiteUser())) notFound();
  const { buildId } = await params;
  const build = buildId.length <= 64 ? await loadBuildView(buildId) : null;
  if (!build) notFound();
  // Keyed, so another build never starts from this one's chat.
  return <BuildChat key={build.id} initial={build} />;
}
