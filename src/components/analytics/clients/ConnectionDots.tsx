import { Compass, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import { INTEGRATION_LABELS, type IntegrationKey } from "@/lib/clients/integrations";

type Mark = { iconUrl: string } | { Icon: React.ComponentType<{ className?: string }> };

const MARKS: Record<IntegrationKey, Mark> = {
  gsc: { iconUrl: PLATFORM_LOGOS.gsc.url },
  ga: { iconUrl: PLATFORM_LOGOS.ga.url },
  gbp: { Icon: MapPin },
  googleAds: { iconUrl: PLATFORM_LOGOS.googleAds.url },
  lsa: { iconUrl: PLATFORM_LOGOS.lsa.url },
  fb: { iconUrl: PLATFORM_LOGOS.facebookAds.url },
  ghl: { iconUrl: PLATFORM_LOGOS.ghl.url },
  geogrid: { iconUrl: PLATFORM_LOGOS.geogrid.url },
  adviceLocal: { Icon: Compass },
};

/** One round mark per linked integration (`clientIntegrations` gives the keys, in order). */
export function ConnectionDots({ items }: { items: IntegrationKey[] }) {
  if (items.length === 0) {
    return <span className="text-[11px] italic text-muted-foreground/50">No integrations</span>;
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {items.map((key) => {
        const label = INTEGRATION_LABELS[key];
        const mark = MARKS[key];
        return (
          <div
            key={key}
            title={label}
            className={cn("h-8 w-8 rounded-full flex items-center justify-center", "bg-card/60 ring-1 ring-inset ring-border/60")}
          >
            {"iconUrl" in mark ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mark.iconUrl} alt={label} className="h-4 w-4 object-contain" loading="lazy" />
            ) : (
              <mark.Icon className="h-3.5 w-3.5 text-muted-foreground" />
            )}
          </div>
        );
      })}
    </div>
  );
}
