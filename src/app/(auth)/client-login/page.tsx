import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ClientLoginForm } from "@/components/auth/client-login-form";
import { BrandProvider } from "@/components/shared/brand-context";
import { BrandLogo } from "@/components/shared/brand-logo";
import { agencyBrandOrNull } from "@/lib/platform/agency-brand";

export default async function ClientLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; agency?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  const { email, agency } = await searchParams;
  // The portal link in a client's welcome email names its agency (E2), so the
  // sign-in card carries that agency's brand. Unknown or absent → the neutral page.
  const brand = await agencyBrandOrNull(agency);
  if (!brand) return <ClientLoginForm initialEmail={email ?? ""} />;
  return (
    <BrandProvider brand={{ name: brand.name, logoLightUrl: brand.logoUrl, logoDarkUrl: brand.logoUrl, houseName: brand.name }}>
      <div className="mb-8 flex flex-col items-start gap-2" data-testid="client-login-agency-brand">
        <BrandLogo variant="full" size="md" tagline="CLIENT PORTAL" />
      </div>
      <ClientLoginForm initialEmail={email ?? ""} />
    </BrandProvider>
  );
}
