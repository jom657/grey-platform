// Admin → Integrations → HighLevel.
//
// Server component: fetches the install URL (built off env config) and
// the current list of connected sub-accounts. Renders the client
// component for interactivity.

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { buildInstallUrl, isCrmConfigured } from "@/lib/crm/oauth";
import { listConnectedLocations } from "@/actions/crm";
import { CrmIntegrationView } from "@/components/admin/CrmIntegrationView";

export default async function AdminCrmIntegrationPage({
  searchParams,
}: {
  // Status flash from the OAuth callback redirect. Carries `status` =
  // "success" | "error" and a human-readable `message`.
  searchParams: Promise<{ status?: string; message?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN") redirect("/dashboard");

  const configured = isCrmConfigured();
  const installUrl = configured ? buildInstallUrl() : null;
  const locations = configured ? await listConnectedLocations() : [];
  const { status, message } = await searchParams;

  return (
    <div className="p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">HighLevel (CRM) Integration</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Connect HighLevel sub-accounts so MagnetOS can surface messages,
            calendar, and contacts inside projects.
          </p>
        </div>

        <CrmIntegrationView
          configured={configured}
          installUrl={installUrl}
          locations={locations}
          flashStatus={status === "success" || status === "error" ? status : null}
          flashMessage={message ?? null}
        />
      </div>
    </div>
  );
}
