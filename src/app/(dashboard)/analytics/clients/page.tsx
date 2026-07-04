import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  listClientAccounts,
  listProjectsForClientPicker,
} from "@/actions/clients";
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

  const [clients, projectOptions] = await Promise.all([
    listClientAccounts(),
    listProjectsForClientPicker(),
  ]);

  return (
    <ClientsAdminView
      clients={clients}
      projectOptions={projectOptions}
      isAdmin={user?.role === "ADMIN"}
    />
  );
}
