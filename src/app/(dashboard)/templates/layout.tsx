import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";

export default async function TemplatesLayout({ children }: { children: React.ReactNode }) {
  if (await scopeIsWhiteLabel(await getAgencyScope())) return <CompanyOnlyPage />;
  return children;
}
