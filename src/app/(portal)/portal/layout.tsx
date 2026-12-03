import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { PortalSignOut } from "@/components/portal/PortalSignOut";
import { PreviewBanner } from "@/components/portal/PreviewBanner";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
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
  const [brand, clientEmail] = await Promise.all([getAgencyBrand(me.agencyId), readClientEmailState(me.agencyId)]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {me.preview && <PreviewBanner brandName={brand.name} />}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border/60 px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          {brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
            <img src={brand.logoUrl} alt={brand.name} className="h-8 w-8 rounded-lg object-contain" />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-sm font-bold text-primary ring-1 ring-inset ring-primary/25">
              {brand.name.trim().charAt(0).toUpperCase()}
            </div>
          )}
          <span className="text-sm font-semibold tracking-tight text-foreground">{brand.name}</span>
        </div>
        {!me.preview && <PortalSignOut />}
      </header>
      <main className="app-canvas flex-1 overflow-auto">
        {/* The 7-day notice before this agency's clients get email in its name (E2). */}
        {clientEmail.state === "SCHEDULED" && (
          <div className="mx-auto w-full max-w-5xl px-4 pt-6 sm:px-6">
            <ClientEmailNotice state={clientEmail} />
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
