import Link from "next/link";
import { PORTAL_WINDOW_LABEL, type PortalWindow } from "@/lib/portal/analytics";

const SHORT: Record<PortalWindow, string> = { "7d": "7 days", "30d": "30 days", mtd: "Month to date" };

/** 7 days / 30 days / month to date, as links (`?window=`), keeping the other query params. */
export function PortalWindowToggle({
  basePath,
  window,
  params = {},
}: {
  basePath: string;
  window: PortalWindow;
  params?: Record<string, string | undefined>;
}) {
  const href = (w: PortalWindow) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set("window", w);
    return `${basePath}?${q.toString()}`;
  };
  return (
    <div className="inline-flex rounded-lg bg-muted p-0.5 text-sm" role="group" aria-label="Date range">
      {(Object.keys(SHORT) as PortalWindow[]).map((w) => (
        <Link
          key={w}
          href={href(w)}
          scroll={false}
          title={PORTAL_WINDOW_LABEL[w]}
          aria-current={w === window ? "true" : undefined}
          className={`rounded-md px-3 py-1 ${w === window ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
        >
          {SHORT[w]}
        </Link>
      ))}
    </div>
  );
}
