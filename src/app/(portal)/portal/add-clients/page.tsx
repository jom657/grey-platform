import { redirect } from "next/navigation";
import { UserPlus } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { loadAddClientsData } from "@/lib/agency-workspace/load-add-clients";
import { AddClients } from "@/components/agency-workspace/AddClients";

// Reads only: the writes go through the actions, which refuse a read-only team MEMBER. For a
// MEMBER the buttons are disabled (readOnly). Agency viewers never see the grey account's errors;
// a team viewer loads as the team (same as the loadAddClients action answers it).
export default async function PortalAddClients({ searchParams }: { searchParams?: Promise<{ google?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const data = await loadAddClientsData(me.agencyId, me.viewer === "team" ? "team" : "agency");
  const sp = await searchParams;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 sm:h-11 sm:w-11">
          <UserPlus className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Add clients</h1>
          <p className="text-sm text-muted-foreground">Connect Google, check the matches, then create and link.</p>
        </div>
      </div>
      <AddClients agencyId={me.agencyId} data={data} readOnly={!me.canWrite} googleParam={sp?.google} />
    </div>
  );
}
