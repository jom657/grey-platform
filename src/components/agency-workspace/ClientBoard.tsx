// The agency Clients view (spec §5.2): setup meter, Needs you, tabs, table.
// A server component with no client JS: the tabs are links that set ?tab=.
// The brand red is only for actions (Add clients) and the Needs you count.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ReportReadyPill, StatusPill } from "./StatusPill";
import { CopyReportLinkButton } from "./CopyReportLinkButton";
import { SERVICE_LABEL, type AgencyBoard, type BoardAccess, type BoardRow, type NeedsYou, type ServiceKey } from "@/lib/agency-workspace/board";

export type BoardTab = "all" | "setup" | "due";
const DAY_MS = 86_400_000;
const COLUMNS: { key: ServiceKey; label: string }[] = [
  { key: "GOOGLE_GBP", label: "Business Profile" },
  { key: "GOOGLE_GSC", label: "Search Console" },
  { key: "GOOGLE_GA", label: "GA4" },
  { key: "GOOGLE_ADS", label: "Ads" },
];
const ACTION_LABEL: Record<NeedsYou["action"], string> = {
  connect_login: "Connect",
  pick_site: "Pick site",
  link: "Link",
  review_reports: "Review",
};
const nf = new Intl.NumberFormat("en-US");
const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const ACCESS_PILL: Record<BoardAccess["state"], string> = {
  done: "bg-[var(--good-soft)] text-good",
  partial: "bg-[var(--warn-soft)] text-warn",
  none: "bg-[var(--bad-soft)] text-bad",
  no_link: "bg-muted text-muted-foreground",
};

/** The Access cell ("2/5", or "No link"), in StatusPill's style; opens the client page's Access panel. */
function AccessPill({ access, href }: { access: BoardAccess; href: string }) {
  const text = access.state === "no_link" && access.done === 0 ? "No link" : `${access.done}/${access.offered}`;
  const label = access.state === "no_link" ? "Access: no link yet" : `Access: ${access.done} of ${access.offered} done`;
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ring-1 ring-inset ring-current/30 transition-colors hover:ring-current",
        ACCESS_PILL[access.state],
      )}
    >
      {text}
      <ChevronRight className="h-3 w-3" aria-hidden />
    </Link>
  );
}

export function parseBoardTab(v: string | undefined): BoardTab {
  return v === "setup" || v === "due" ? v : "all";
}

function isDue(nextReport: string | null, today: Date): boolean {
  if (!nextReport) return false;
  const todayMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const diff = (Date.parse(nextReport) - todayMs) / DAY_MS;
  return diff >= 0 && diff <= 7;
}

export function ClientBoard({
  board,
  host,
  agencyId,
  tab = "all",
  today = new Date(),
  canAdd = true,
  showSummary = true,
  inPortal = false,
}: {
  board: AgencyBoard;
  host: "portal" | "team";
  agencyId: string;
  tab?: BoardTab;
  today?: Date;
  /** False for a team MEMBER: Add clients is ADMIN/MANAGER only (its page 404s for MEMBER). */
  canAdd?: boolean;
  /** False on the team's agency page, where the setup checklist above takes their place. */
  showSummary?: boolean;
  /** Team working inside the agency's portal: links stay in the portal (client pages, Add clients, and the tabs under `/portal?view=board`); the team behaviours stay. */
  inPortal?: boolean;
}) {
  const portalLinks = host === "portal" || inPortal;
  const base = portalLinks ? "/portal" : `/admin/agencies/${agencyId}`;
  const clientHref = (id: string) => `${base}/clients/${id}`;
  const addHref = `${base}/add-clients`;
  // The board's own tabs: the portal home, the old team page, or the Board tab of the portal's Clients page.
  const tabBase = inPortal ? "/portal?view=board" : base;
  const tabHref = (t: BoardTab) => (t === "all" ? tabBase : `${tabBase}${tabBase.includes("?") ? "&" : "?"}tab=${t}`);
  // Team only: the client page opens on that account's picker (or the report day field).
  const focusHref = (id: string, focus: string | null) =>
    host === "team" && focus ? `${clientHref(id)}?focus=${focus}` : clientHref(id);
  const accessHref = (id: string) => `${clientHref(id)}#access`;
  // An access item (invite to accept, property to pick) opens the Access panel; on the team
  // console a property pick opens that account's picker instead.
  const needsHref = (n: NeedsYou & { clientAccountId: string }) =>
    n.anchor === "access" && (host === "portal" || !n.service) ? accessHref(n.clientAccountId) : focusHref(n.clientAccountId, n.service);

  const addButton = canAdd ? (
    <Link href={addHref} className={cn(buttonVariants({ size: "sm" }), "rounded-full")}>
      Add clients
    </Link>
  ) : null;

  if (board.rows.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-16 text-center">
        <p className="font-semibold text-foreground">No clients yet</p>
        <p className="mb-5 mt-1 text-sm text-muted-foreground">Add your clients and link their Google accounts to start reporting.</p>
        {addButton}
      </div>
    );
  }

  const total = board.rows.length;
  const { full, partial, none } = board.counts;
  const needsSetup = board.rows.filter((r) => r.setup !== "full").length;
  const dueCount = board.rows.filter((r) => isDue(r.nextReport, today)).length;
  const visible: BoardRow[] =
    tab === "setup" ? board.rows.filter((r) => r.setup !== "full") : tab === "due" ? board.rows.filter((r) => isDue(r.nextReport, today)) : board.rows;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const tabs: { key: BoardTab; label: string; count: number; href: string }[] = [
    { key: "all", label: "All", count: total, href: tabHref("all") },
    { key: "setup", label: "Needs setup", count: needsSetup, href: tabHref("setup") },
    { key: "due", label: "Report due", count: dueCount, href: tabHref("due") },
  ];

  return (
    <div className="space-y-4">
      {showSummary && (
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-sm font-semibold text-foreground">Setup</h2>
          <div className="mb-3 mt-3 flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${full} fully linked, ${partial} partly linked, ${none} nothing linked yet`}>
            <span style={{ width: pct(full) }} className="bg-good" />
            <span style={{ width: pct(partial) }} className="bg-warn" />
            <span style={{ width: pct(none) }} className="bg-bad" />
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-good" /><b className="font-semibold text-foreground">{full}</b> Fully linked</span>
            <span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-warn" /><b className="font-semibold text-foreground">{partial}</b> Partly linked</span>
            <span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-bad" /><b className="font-semibold text-foreground">{none}</b> Nothing linked yet</span>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            Needs you
            {board.needsYou.length > 0 && (
              <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">{board.needsYou.length}</span>
            )}
          </h2>
          {board.needsYou.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Nothing needs you right now.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {board.needsYou.map((n, i) => (
                <li key={`${n.clientAccountId ?? "all"}-${n.action}-${i}`} className="flex items-center justify-between gap-3 py-2 text-sm text-foreground">
                  <span>{n.text}</span>
                  {n.clientAccountId ? (
                    <Link href={needsHref({ ...n, clientAccountId: n.clientAccountId })} className="shrink-0 font-medium text-primary hover:underline">
                      {ACTION_LABEL[n.action]}
                    </Link>
                  ) : (
                    <Link href={tabHref("due")} className="shrink-0 font-medium text-primary hover:underline">
                      {ACTION_LABEL[n.action]}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <nav className="flex gap-1" aria-label="Client filter">
            {tabs.map((t) => (
              <Link
                key={t.key}
                href={t.href}
                aria-current={t.key === tab ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1 text-sm font-medium transition-colors",
                  t.key === tab ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted",
                )}
              >
                {`${t.label} ${t.count}`}
              </Link>
            ))}
          </nav>
          {addButton}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Client</th>
                {COLUMNS.map((c) => (
                  <th key={c.key} className="px-3 py-2.5 font-medium">{c.label}</th>
                ))}
                <th className="px-3 py-2.5 font-medium">Access</th>
                <th className="px-3 py-2.5 font-medium">Search clicks, 30 days</th>
                <th className="px-3 py-2.5 font-medium">Next report</th>
                <th className="w-10 px-3 py-2.5"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length + 5} className="px-4 py-8 text-center text-muted-foreground">No clients in this view.</td>
                </tr>
              )}
              {visible.map((r) => (
                <tr key={r.clientAccountId} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={clientHref(r.clientAccountId)} className="font-medium text-foreground hover:underline">{r.businessName}</Link>
                      {r.reportReady && <ReportReadyPill />}
                    </div>
                    {r.website && <p className="text-xs text-muted-foreground">{r.website}</p>}
                  </td>
                  {COLUMNS.map((c) => (
                    <td key={c.key} className="px-3 py-3">
                      <StatusPill
                        state={r.cells[c.key]}
                        href={host === "team" ? focusHref(r.clientAccountId, c.key) : undefined}
                        label={SERVICE_LABEL[c.key]}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-3">
                    <AccessPill access={r.access} href={accessHref(r.clientAccountId)} />
                  </td>
                  <td className="px-3 py-3 tabular-nums">
                    {r.searchClicks30d == null ? <span className="text-muted-foreground">Waiting for data</span> : nf.format(r.searchClicks30d)}
                  </td>
                  <td className="px-3 py-3 text-foreground">
                    {r.nextReport ? (
                      dateFmt.format(new Date(r.nextReport))
                    ) : host === "team" ? (
                      <Link href={focusHref(r.clientAccountId, "report-day")} className="font-medium text-primary hover:underline">
                        Set report day
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">No report day set</span>
                    )}
                  </td>
                  <td className="px-3 py-1 text-right whitespace-nowrap">
                    <CopyReportLinkButton clientAccountId={r.clientAccountId} scope={host === "team" ? "team" : "portal"} businessName={r.businessName} />
                    <Link
                      href={clientHref(r.clientAccountId)}
                      aria-label={`Open ${r.businessName}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
