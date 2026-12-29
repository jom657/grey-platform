"use client";

// Our team's website builds, newest work first. The page gives the rows; they are read again when the
// list opens (going back can show an old page) and every RUN_POLL_MS while a build is working.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Plus } from "lucide-react";
import { listWebsiteBuilds } from "@/actions/websites";
import { RUN_POLL_MS } from "@/components/agency-agents/chat-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BuildSummary, WebsiteClient } from "@/lib/websites/read";
import { stageLabel } from "@/lib/websites/stages";
import { NewBuildDialog } from "./NewBuildDialog";

const COLUMNS = "md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]";
const COLUMNS_WITH_AGENCY = "md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]";

export function WebsitesList({
  builds,
  agencyId,
  linkedClient,
}: {
  builds: BuildSummary[];
  /** The agency picked in the sidebar; null shows every agency's builds. */
  agencyId: string | null;
  /** The client named in the address, when a build can be started for it. */
  linkedClient: WebsiteClient | null;
}) {
  // A re-read belongs to the rows it started from: new rows from the page (another agency) drop it.
  const [reread, setReread] = useState<{ from: BuildSummary[]; rows: BuildSummary[] } | null>(null);
  const rows = reread?.from === builds ? reread.rows : builds;
  const working = rows.some((b) => b.running);

  useEffect(() => {
    let left = false;
    let busy = false;
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await listWebsiteBuilds({ agencyId: agencyId ?? undefined });
        if (!left && Array.isArray(res)) setReread({ from: builds, rows: res });
      } catch {
        // Quiet: the rows on screen stay, and the next turn tries again.
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = working ? setInterval(() => void read(), RUN_POLL_MS) : null;
    return () => {
      left = true;
      if (timer) clearInterval(timer);
    };
  }, [builds, agencyId, working]);

  // The address opens the dialog too (?client=, from a client's page). Closing takes it out of the address,
  // so a reload or going back doesn't open it again.
  const linked = useSearchParams().has("client");
  const [open, setOpen] = useState(false);
  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next && linked) window.history.replaceState(null, "", "/websites");
  }

  const newBuild = (
    <Button type="button" className="h-10" onClick={() => setOpen(true)}>
      <Plus /> New build
    </Button>
  );
  const columns = agencyId ? COLUMNS : COLUMNS_WITH_AGENCY;

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Websites</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Client websites our team builds in a chat with the website agent, for {agencyId ? "this agency" : "every agency"}.
          </p>
        </div>
        {rows.length > 0 && newBuild}
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-6">
          <p className="text-sm text-muted-foreground">No websites yet.</p>
          {newBuild}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div aria-hidden className={cn("hidden gap-4 border-b border-border px-5 py-3 text-xs font-medium text-muted-foreground md:grid", columns)}>
            <span>Client</span>
            {!agencyId && <span>Agency</span>}
            <span>Build</span>
            <span>Stage</span>
            <span>Updated</span>
          </div>
          <ul className="divide-y divide-border">
            {rows.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/websites/${encodeURIComponent(b.id)}`}
                  className={cn(
                    "grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 px-5 py-3.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:items-center",
                    columns,
                  )}
                >
                  <span className="truncate font-medium text-foreground" title={b.clientName}>{b.clientName}</span>
                  {!agencyId && <span className="truncate" title={b.agencyName}>{b.agencyName}</span>}
                  <span className="truncate text-foreground" title={b.title}>{b.title}</span>
                  <span>{stageLabel(b.stage)}</span>
                  <span className="flex flex-wrap items-center gap-x-2">
                    {/* The clock moves between the server's render and the browser's. */}
                    <span suppressHydrationWarning>{formatDistanceToNow(new Date(b.updatedAt), { addSuffix: true })}</span>
                    {b.running && (
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> working…
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <NewBuildDialog open={open || linked} onOpenChange={changeOpen} agencyId={agencyId} client={linked ? linkedClient : null} fromAddress={linked} />
    </div>
  );
}
