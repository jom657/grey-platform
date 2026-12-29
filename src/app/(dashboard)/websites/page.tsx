import { notFound } from "next/navigation";
import { getAgencyScope } from "@/lib/agencies/scope";
import { websiteUser } from "@/lib/websites/access";
import { findClients, loadBuilds } from "@/lib/websites/read";
import { WebsitesList } from "@/components/websites/WebsitesList";

export const dynamic = "force-dynamic";

// Our team's website builds. websiteUser() comes before anything else is read: the sidebar only hides
// the entry, this is what keeps everyone else out. The agency picked in the sidebar narrows the view.
// ?client=<id> (the link on a client's page) opens New build with that client chosen.
export default async function WebsitesPage({ searchParams }: { searchParams: Promise<{ client?: string | string[] }> }) {
  if (!(await websiteUser())) notFound();
  const { client } = await searchParams;
  const linkedId = typeof client === "string" && client.length > 0 && client.length <= 64 ? client : null;
  const agencyId = await getAgencyScope();
  const [builds, linked] = await Promise.all([
    loadBuilds({ agencyId: agencyId ?? undefined }),
    linkedId ? findClients({ query: "", clientAccountId: linkedId }) : [],
  ]);
  return <WebsitesList builds={builds} agencyId={agencyId} linkedClient={linked[0] ?? null} />;
}
