import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getClientProjectsLite } from "@/actions/client-home";
import { getClientPlan } from "@/actions/onboarding";
import { PlanView, type PlanProject } from "@/components/plan/PlanView";

// Client-facing "Your plan" page. Lists each linked project's services with
// billing status, cadence, and last-paid date, plus self-serve "Add a service".
// CLIENT-only — the team manages services from Project Settings instead.
export default async function PlanPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "CLIENT") redirect("/dashboard");

  const projectsLite = await getClientProjectsLite();
  const projects: PlanProject[] = await Promise.all(
    projectsLite.map(async (p) => ({
      projectId: p.id,
      projectName: p.name,
      plan: (await getClientPlan(p.id)) ?? [],
    })),
  );

  return <PlanView projects={projects} />;
}
