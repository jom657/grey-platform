"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { PORTAL_WINDOW_LABEL, type PortalWindow } from "@/lib/portal/window";

// Segmented link toggles for portal query params. Hrefs are built from the
// live URL (useSearchParams follows client-side tab switches), so changing one
// param keeps the others (?source=, ?window=, ?period=).

function ParamToggle<V extends string>({
  param,
  value,
  options,
  label,
}: {
  param: string;
  value: V;
  options: { value: V; text: string; title?: string }[];
  label: string;
}) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const href = (v: V) => {
    const q = new URLSearchParams(sp.toString());
    q.set(param, v);
    return `${pathname}?${q.toString()}`;
  };
  return (
    <div className="inline-flex rounded-lg bg-muted p-0.5 text-sm" role="group" aria-label={label}>
      {options.map((o) => (
        <Link
          key={o.value}
          href={href(o.value)}
          scroll={false}
          title={o.title}
          aria-current={o.value === value ? "true" : undefined}
          className={`rounded-md px-3 py-1 ${o.value === value ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
        >
          {o.text}
        </Link>
      ))}
    </div>
  );
}

const WINDOWS: { value: PortalWindow; text: string; title: string }[] = [
  { value: "7d", text: "7 days", title: PORTAL_WINDOW_LABEL["7d"] },
  { value: "30d", text: "30 days", title: PORTAL_WINDOW_LABEL["30d"] },
  { value: "mtd", text: "Month to date", title: PORTAL_WINDOW_LABEL.mtd },
];

/** 7 days / 30 days / month to date (`?window=`). */
export function PortalWindowToggle({ window }: { window: PortalWindow }) {
  return <ParamToggle param="window" value={window} options={WINDOWS} label="Date range" />;
}

/** Reports: Week / Month (`?period=`). */
export function PortalPeriodToggle({ period }: { period: "week" | "month" }) {
  return (
    <ParamToggle
      param="period"
      value={period}
      options={[
        { value: "week", text: "Week" },
        { value: "month", text: "Month" },
      ]}
      label="Report period"
    />
  );
}
