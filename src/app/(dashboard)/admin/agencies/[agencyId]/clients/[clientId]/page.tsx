import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { prisma } from "@/lib/prisma";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";

// A client's page for the team, inside its agency. The agency id in the URL
// must own the client: another agency's client id is a 404.
export default async function AgencyClientPage({
  params,
}: {
  params: Promise<{ agencyId: string; clientId: string }>;
}) {
  await requireAdminOrManager();
  const { agencyId, clientId } = await params;
  const client = await prisma.clientAccount.findFirst({
    where: { id: clientId, agencyId },
    select: { id: true, businessName: true, website: true, agency: { select: { name: true } } },
  });
  if (!client) notFound();

  return (
    <div className="mx-auto max-w-[1100px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <Link
          href={`/admin/agencies/${agencyId}`}
          className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {client.agency.name}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{client.businessName}</h1>
        {client.website && <p className="text-sm text-muted-foreground">{client.website}</p>}
      </div>

      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-4 text-lg font-semibold text-foreground">Data sources</h2>
        <DataSourcesCard clientAccountId={client.id} />
      </section>

      {/* Task 11 adds its panels here (below Data sources). */}
    </div>
  );
}
