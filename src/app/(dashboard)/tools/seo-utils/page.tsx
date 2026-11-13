import { MapPin } from "lucide-react";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { seoUtilsConfigured } from "@/lib/seo-utils/bridge";
import { listSeoUtilsLinks } from "@/actions/seo-utils";
import { SeoUtilsLinksView } from "@/components/tools/seo-utils/SeoUtilsLinksView";

export const dynamic = "force-dynamic";

export default async function SeoUtilsPage() {
  await requireAdminOrManager(); // any team role (blocks CLIENT)
  if (await scopeIsWhiteLabel(await getAgencyScope())) return <CompanyOnlyPage />;
  const initial = await listSeoUtilsLinks("GRID");

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
            <MapPin className="h-3.5 w-3.5" />
            Tools · SEO Utils
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">SEO Utils</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Link each SEO Utils report to its client. Only linked reports show on a client&apos;s Analytics tab.
          </p>
        </div>
      </header>

      <SeoUtilsLinksView initial={initial} configured={seoUtilsConfigured()} />
    </div>
  );
}
