import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  listClientsWithProjects,
  listProjectsForPicker,
} from "@/actions/analytics-clients";
import { isMagnetConfigured } from "@/lib/magnet/db";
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

  if (!isMagnetConfigured()) {
    return (
      <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8">
        <div className="rounded-2xl border border-border/60 p-6 text-[13px] text-muted-foreground">
          Analytics is not configured. Set <code>MAGNET_DATABASE_URL</code> to
          enable.
        </div>
      </div>
    );
  }

  const [clients, projectOptions] = await Promise.all([
    listClientsWithProjects(),
    listProjectsForPicker(),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8">
      <ClientsAdminView clients={clients} projectOptions={projectOptions} />
    </div>
  );
}
