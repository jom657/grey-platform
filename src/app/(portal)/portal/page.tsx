import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Users } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { listPortalClients } from "@/lib/portal/clients";
import { getPortalAnalyticsHome, parsePortalWindow, type PortalClientHeadline } from "@/lib/portal/analytics";
import { PortalAnalyticsUnavailable, PortalKpiStrip } from "@/components/portal/PortalKpiStrip";
import { PortalWindowToggle } from "@/components/portal/PortalWindowToggle";

const nf = new Intl.NumberFormat("en-US");
const money = (n: number) => `$${nf.format(Math.round(n))}`;

const SOURCE_CHIPS: { key: keyof PortalClientHeadline["links"]; label: string }[] = [
  { key: "gsc", label: "Search Console" },
  { key: "ga", label: "GA4" },
  { key: "googleAds", label: "Google Ads" },
  { key: "lsa", label: "LSA" },
  { key: "gbp", label: "Business Profile" },
  { key: "fb", label: "Facebook Ads" },
];

function Headline({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="w-20 text-right">
      <p className="text-sm font-semibold tabular-nums text-foreground">{value ?? "—"}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-400",
  ONBOARDING: "bg-primary/12 text-primary ring-primary/25",
};

export default async function PortalHome({ searchParams }: { searchParams?: Promise<{ window?: string }> } = {}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const window = parsePortalWindow((await searchParams)?.window);
  const [clients, analytics] = await Promise.all([listPortalClients(me.agencyId), getPortalAnalyticsHome(me.agencyId, window)]);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 sm:h-11 sm:w-11">
          <Users className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Clients</h1>
          <p className="text-sm text-muted-foreground">
            {clients.length === 1 ? "1 client" : `${clients.length} clients`}
          </p>
        </div>
      </div>

      {analytics?.state === "ready" && clients.length > 0 && (
        <section className="analytics-stage mt-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{analytics.windowLabel} · all active clients</p>
            <PortalWindowToggle window={window} />
          </div>
          <PortalKpiStrip kpis={analytics.kpis} />
        </section>
      )}
      {analytics?.state === "unavailable" && clients.length > 0 && (
        <section className="mt-6">
          <PortalAnalyticsUnavailable />
        </section>
      )}

      {clients.length === 0 ? (
        <div className="mt-10 flex flex-col items-center rounded-2xl border border-border/60 bg-card px-6 py-16 text-center">
          <p className="font-semibold text-foreground">No clients yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Clients you add will show up here.</p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card">
          {clients.map((c) => {
            const h = analytics?.state === "ready" ? analytics.headlines[c.id] : undefined;
            return (
            <li key={c.id}>
              <Link
                href={`/portal/clients/${c.id}`}
                className="group flex items-center gap-4 px-4 py-4 transition-colors hover:bg-muted/50 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{c.businessName}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {c.projectId
                      ? c.onboardingPct === null
                        ? "Onboarding not started"
                        : `Onboarding ${c.onboardingPct}% complete`
                      : "Being set up"}
                  </p>
                  {h && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {SOURCE_CHIPS.map((x) => (
                        <span
                          key={x.key}
                          title={h.links[x.key] ? `${x.label} connected` : `${x.label} not connected`}
                          className={`rounded-full px-1.5 py-px text-[10px] font-medium ring-1 ring-inset ${
                            h.links[x.key] ? "bg-primary/10 text-primary ring-primary/20" : "text-muted-foreground/70 ring-border line-through decoration-muted-foreground/40"
                          }`}
                        >
                          {x.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {h && (
                  <div className="hidden items-center gap-1 md:flex">
                    <Headline label="Leads" value={h.leads == null ? null : nf.format(h.leads)} />
                    <Headline label="Search clicks" value={h.gscClicks == null ? null : nf.format(h.gscClicks)} />
                    <Headline label="Sessions" value={h.sessions == null ? null : nf.format(h.sessions)} />
                    <Headline label="Ad spend" value={h.spend == null ? null : money(h.spend)} />
                  </div>
                )}
                {!h && c.projectId && c.onboardingPct !== null && (
                  <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
                    <div className="h-full rounded-full bg-primary" style={{ width: `${c.onboardingPct}%` }} />
                  </div>
                )}
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset ${
                    STATUS_STYLE[c.status] ?? "bg-muted text-muted-foreground ring-border"
                  }`}
                >
                  {c.status.toLowerCase()}
                </span>
                <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
