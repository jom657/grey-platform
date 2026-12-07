import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listPortalProjects } from "@/actions/portal-projects";
import { PortalProjectList } from "@/components/portal/projects/PortalProjectList";

export const metadata = { title: "Projects" };

export default async function PortalProjectsPage() {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (!(await agencyHasTasks(me.agencyId))) notFound();
  const res = await listPortalProjects();
  if (!res.ok) throw new Error(res.error);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">Projects</h1>
      <p className="mb-4 text-sm text-muted-foreground">One project per client, with sub-projects for each kind of work.</p>
      <PortalProjectList clients={res.clients} />
    </div>
  );
}
