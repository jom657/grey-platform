import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { listPortalClientAccounts } from "@/actions/portal-clients";
import { ClientsAdminView } from "@/components/analytics/clients/ClientsAdminView";

// The agency's Clients page: the same view the team has, scoped to this agency's own clients.
export default async function PortalHome() {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const clients = await listPortalClientAccounts();
  return <ClientsAdminView host="portal" clients={clients} readOnly={me.preview} />;
}
