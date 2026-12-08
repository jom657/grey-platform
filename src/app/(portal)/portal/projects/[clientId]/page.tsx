import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { getPortalProject, getPortalProjectOverview } from "@/actions/portal-projects";
import { PortalProjectView } from "@/components/portal/projects/PortalProjectView";
import { PortalProjectOverview } from "@/components/portal/projects/PortalProjectOverview";

export const metadata = { title: "Project" };

export default async function PortalProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ sp?: string | string[] }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (!(await agencyHasTasks(me.agencyId))) notFound();
  const { clientId } = await params;
  const { sp } = await searchParams;
  // No ?sp= opens the overview of the client's sub-projects; ?sp= opens that sub-project's board.
  if (typeof sp !== "string") {
    const res = await getPortalProjectOverview(clientId);
    // Another agency's client, or an unknown id, is a 404.
    if (!res.ok) {
      if (res.error === "Not found") notFound();
      throw new Error(res.error);
    }
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <PortalProjectOverview client={res.client} project={res.project} summaries={res.summaries} readOnly={!me.canWrite} />
      </div>
    );
  }

  const res = await getPortalProject(clientId, sp);
  if (!res.ok) {
    if (res.error === "Not found") notFound();
    throw new Error(res.error);
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-6">
      <PortalProjectView
        client={res.client}
        project={res.project}
        selected={res.selected}
        board={res.board}
        people={res.people}
        readOnly={!me.canWrite}
      />
    </div>
  );
}
