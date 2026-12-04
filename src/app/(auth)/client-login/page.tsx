import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ClientLoginForm } from "@/components/auth/client-login-form";
import { BrandProvider } from "@/components/shared/brand-context";
import { BrandLogo } from "@/components/shared/brand-logo";
import { agencyBrandOrNull } from "@/lib/platform/agency-brand";
import { verifyBrandToken } from "@/lib/platform/brand-link";

// Client-facing: never our red. Neutral slate in place of the platform accent.
const NEUTRAL_ACCENT = {
  "--primary": "#334155",
  "--ring": "#334155",
  "--brand-purple": "#334155",
  "--brand-blue": "#475569",
} as React.CSSProperties;

export default async function ClientLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; b?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  const { email, b } = await searchParams;
  // The portal link in a client's welcome email carries a token we signed for
  // that agency and that address (E2 review). Only a valid token brands the
  // page; anything unsigned, edited or for another address gets the neutral page.
  const agencyId = verifyBrandToken(b, email);
  const brand = await agencyBrandOrNull(agencyId);
  if (!brand) {
    return (
      <div style={NEUTRAL_ACCENT}>
        <ClientLoginForm initialEmail={email ?? ""} />
      </div>
    );
  }
  return (
    <div style={NEUTRAL_ACCENT}>
    <BrandProvider brand={{ name: brand.name, logoLightUrl: brand.logoUrl, logoDarkUrl: brand.logoUrl, houseName: brand.name }}>
      <div className="mb-8 flex flex-col items-start gap-2" data-testid="client-login-agency-brand">
        <BrandLogo variant="full" size="md" tagline="CLIENT PORTAL" />
      </div>
      <ClientLoginForm initialEmail={email ?? ""} brandToken={b} />
    </BrandProvider>
    </div>
  );
}
