import { notFound } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { loadAddClientsData } from "@/lib/agency-workspace/load-add-clients";
import { AddClients } from "@/components/agency-workspace/AddClients";
import prisma from "@/lib/prisma";

// Active team ADMIN or MANAGER only, by the database role (not requireAdminOrManager, which admits MEMBER).
export default async function AdminAddClients({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string }>;
  searchParams?: Promise<{ google?: string }>;
}) {
  const { agencyId } = await params;
  const userId = (await auth())?.user?.id;
  if (!userId || !(await teamMayConnectReportingLogin(userId))) notFound();
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } });
  if (!agency) notFound();
  const data = await loadAddClientsData(agencyId, "team");
  const sp = await searchParams;
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <Link href={`/admin/agencies/${agencyId}`} className="text-sm text-muted-foreground hover:text-foreground">
          Back to {agency.name}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">Add clients</h1>
      </div>
      <AddClients agencyId={agencyId} data={data} googleParam={sp?.google} scope="team" />
    </div>
  );
}
