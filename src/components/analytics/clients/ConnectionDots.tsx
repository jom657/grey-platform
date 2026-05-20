import { Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";

type Chip = {
  label: string;
  value: string | null | undefined;
  /** Remote logo URL — preferred. */
  iconUrl?: string;
  /** Lucide fallback for one-offs (currently AdviceLocal — no canonical logo). */
  Icon?: React.ComponentType<{ className?: string }>;
};

export function ConnectionDots({
  ga,
  gads,
  fb,
  lsa,
  ghl,
  geogrids,
  geogridLinks,
  adviceLocal,
}: {
  ga: string | null;
  gads: string | null;
  fb: string | null;
  lsa: string | null;
  ghl: string | null;
  geogrids?: string | null;
  geogridLinks?: string | null;
  adviceLocal?: string | null;
}) {
  const all: Chip[] = [
    { label: "Google Analytics", value: ga, iconUrl: PLATFORM_LOGOS.ga.url },
    { label: "Google Ads", value: gads, iconUrl: PLATFORM_LOGOS.googleAds.url },
    { label: "Facebook Ads", value: fb, iconUrl: PLATFORM_LOGOS.facebookAds.url },
    { label: "Local Service Ads", value: lsa, iconUrl: PLATFORM_LOGOS.lsa.url },
    { label: "Go High Level", value: ghl, iconUrl: PLATFORM_LOGOS.ghl.url },
    {
      label: "Geogrids",
      value: geogrids || geogridLinks,
      iconUrl: PLATFORM_LOGOS.geogrid.url,
    },
    { label: "AdviceLocal", value: adviceLocal, Icon: Compass },
  ];

  const active = all.filter((c) => !!c.value?.toString().trim());

  if (active.length === 0) {
    return (
      <span className="text-[11px] italic text-muted-foreground/50">
        No integrations
      </span>
    );
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {active.map(({ label, iconUrl, Icon }) => (
        <div
          key={label}
          title={label}
          className={cn(
            "h-8 w-8 rounded-full flex items-center justify-center",
            "bg-card/60 ring-1 ring-inset ring-border/60"
          )}
        >
          {iconUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={iconUrl}
              alt={label}
              className="h-4 w-4 object-contain"
              loading="lazy"
            />
          ) : Icon ? (
            <Icon className="h-3.5 w-3.5 text-fuchsia-400" />
          ) : null}
        </div>
      ))}
    </div>
  );
}
