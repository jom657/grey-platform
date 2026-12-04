import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { listClientAccounts } from "@/actions/clients";
import { listAgencies } from "@/actions/agencies";
import { getAgencyScope } from "@/lib/agencies/scope";
import { ClientsAdminView } from "@/components/analytics/clients/ClientsAdminView";

export const dynamic = "force-dynamic";

export default async function AnalyticsClientsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") {
    redirect("/dashboard");
  }

  const [clients, agencies] = await Promise.all([
    listClientAccounts(),
    listAgencies(),
  ]);

  return (
    <ClientsAdminView
      clients={clients}
      agencies={agencies}
      defaultAgencyId={await getAgencyScope()}
    />
  );
}
