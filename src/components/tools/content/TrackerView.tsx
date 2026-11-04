"use client";

import { useState, useTransition } from "react";
import { RefreshCw, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getBlogTracker, type TrackerData } from "@/actions/blog-tracker";
import { TrackerTable, downloadTrackerCsv, removeTrackerTopic } from "./TrackerTable";
import { BlogPostPanel } from "./BlogPostPanel";
import { ClientSelect } from "./ClientSelect";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import { needsYouKeys, type NeedsYouKey } from "@/lib/blog/needs-you";
import { NeedsYouStrip } from "./NeedsYouStrip";
import { CONTENT_TAB_EVENT } from "./ContentTabs";

const ALL = "__all";

// Tools → Content → Tracker: every client's keywords and posts, idea → published.
export function TrackerView({
  initial,
  clients,
}: {
  initial: TrackerData;
  clients: { id: string; businessName: string }[];
}) {
  const [data, setData] = useState(initial);
  const [filter, setFilter] = useState<NeedsYouKey | null>(null);
  const rows = filter ? data.rows.filter((r) => needsYouKeys(r).includes(filter)) : data.rows;
  const [client, setClient] = useState(ALL);
  const [open, setOpen] = useState<{ id: string; focus?: PanelFocus } | null>(null);
  const [loading, startLoading] = useTransition();

  const refetch = (c = client) =>
    startLoading(async () =>
      setData(await getBlogTracker(c === ALL ? undefined : c)),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ClientSelect
          value={client}
          onChange={(v) => {
            setClient(v);
            refetch(v);
          }}
          clients={clients}
          allLabel="All clients"
          className="h-9 w-56"
        />
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 ml-auto"
          disabled={rows.length === 0}
          onClick={() =>
            downloadTrackerCsv(
              rows,
              client === ALL
                ? "all-clients"
                : (clients.find((c) => c.id === client)?.businessName ??
                    "client"),
            )
          }
        >
          <Download className="h-3.5 w-3.5" />
          Download CSV
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5"
          disabled={loading}
          onClick={() => refetch()}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      <NeedsYouStrip
        counts={data.needsYou}
        active={filter}
        onSelect={(k) => {
          if (k === "KEYWORDS") return void window.dispatchEvent(new CustomEvent(CONTENT_TAB_EVENT, { detail: "keywords" }));
          setFilter(k);
        }}
      />

      <TrackerTable
        rows={rows}
        showClient={client === ALL}
        onOpen={(id, focus) => setOpen({ id, focus })}
        onRemove={(id) => removeTrackerTopic(id, () => refetch())}
        onChanged={() => refetch()}
      />

      {open && (
        <BlogPostPanel
          key={`${open.id}:${open.focus ?? ""}`}
          id={open.id}
          focus={open.focus}
          onOpenChange={(o) => !o && setOpen(null)}
          onChanged={() => refetch()}
        />
      )}
    </div>
  );
}
