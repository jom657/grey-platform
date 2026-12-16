import type { Metadata } from "next";
import { findAgencyByIntakeToken } from "@/lib/intake/links";
import { formIsUsable, loadBasicIntakeForm } from "@/lib/intake/basic-form";
import { brandForAgency } from "@/lib/platform/brand";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";
import { IntakeForm } from "@/components/intake/IntakeForm";

// Public intake form (no login). Shows the agency's brand, or a neutral one;
// never the house agency's. An unknown or rotated link says so neutrally.

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const agency = await findAgencyByIntakeToken((await params).token);
  const usable = agency ? formIsUsable(await loadBasicIntakeForm(agency)) : false;
  const robots = { index: false, follow: false };
  if (!agency || !usable) return { title: "Link not active", robots, icons: { icon: NEUTRAL_ICON } };
  const brand = brandForAgency(agency);
  return { title: brand.name, robots, icons: { icon: brand.logoUrl ?? NEUTRAL_ICON } };
}

export default async function IntakePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const agency = await findAgencyByIntakeToken(token);

  // An unknown or rotated link, or a form missing its always-asked fields (catalog not
  // seeded or unreadable), shows the same neutral state.
  const form = agency ? await loadBasicIntakeForm(agency) : null;
  if (!agency || !form || !formIsUsable(form)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background px-6">
        <p className="text-center text-sm text-muted-foreground">This link is no longer active.</p>
      </div>
    );
  }

  const brand = brandForAgency(agency);

  return (
    <div className="min-h-dvh bg-background">
      <header className="flex h-14 items-center gap-2.5 border-b border-border/60 px-4 sm:px-6">
        {brand.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
          <img src={brand.logoUrl} alt={brand.name} className="h-8 w-8 rounded-lg object-contain" />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-sm font-bold text-primary ring-1 ring-inset ring-primary/25">
            {brand.name.trim().charAt(0).toUpperCase()}
          </div>
        )}
        <span className="text-sm font-semibold tracking-tight text-foreground">{brand.name}</span>
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <IntakeForm
          token={token}
          brandName={brand.name}
          intro={form.intro}
          fields={form.fields}
        />
      </main>
    </div>
  );
}
