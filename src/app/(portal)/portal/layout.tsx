import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { PortalSidebar } from "@/components/portal/PortalSidebar";
import { PreviewBanner } from "@/components/portal/PreviewBanner";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { readClientEmailState } from "@/lib/agencies/client-email-notice";

export async function generateMetadata(): Promise<Metadata> {
  const me = await portalAuth();
  if (!me) return {};
  return { title: (await getAgencyBrand(me.agencyId)).name };
}

// Agency staff only, or a platform ADMIN previewing the agency as its owner
// (read-only, banner on top). Shows the agency's own brand, never the platform's or Magnet's.
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  // Read-only on page load: the notice date is set by the send path and the team's agency page.
  const [brand, clientEmail, tasksOn] = await Promise.all([
    getAgencyBrand(me.agencyId),
    readClientEmailState(me.agencyId),
    agencyHasTasks(me.agencyId),
  ]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {me.preview && <PreviewBanner brandName={brand.name} />}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <PortalSidebar brandName={brand.name} logoUrl={brand.logoUrl ?? null} showSignOut={!me.preview} tasks={tasksOn} />
        <main className="app-canvas min-w-0 flex-1 overflow-auto">
        {/* The 7-day notice before this agency's clients get email in its name (E2). */}
        {clientEmail.state === "SCHEDULED" && (
          <div className="mx-auto w-full max-w-5xl px-4 pt-6 sm:px-6">
            <ClientEmailNotice state={clientEmail} />
          </div>
        )}
        {children}
        </main>
      </div>
    </div>
  );
}
