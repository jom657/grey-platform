"use client";

import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getBlogTracker } from "@/actions/blog-tracker";
import type { TrackerRow } from "@/lib/blog/tracker";
import { TrackerTable } from "./TrackerTable";
import { BlogPostPanel } from "./BlogPostPanel";
import { ClientSelect } from "./ClientSelect";

const ALL = "__all";

// Tools → Content → Tracker: every client's keywords and posts, idea → published.
export function TrackerView({
  initialRows,
  clients,
}: {
  initialRows: TrackerRow[];
  clients: { id: string; businessName: string }[];
}) {
  const [rows, setRows] = useState(initialRows);
  const [client, setClient] = useState(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();

  const refetch = (c = client) => startLoading(async () => setRows(await getBlogTracker(c === ALL ? undefined : c)));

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
        <Button variant="outline" size="sm" className="h-9 gap-1.5 ml-auto" disabled={loading} onClick={() => refetch()}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <TrackerTable rows={rows} showClient={client === ALL} onOpen={setOpenId} />

      {openId && (
        <BlogPostPanel
          key={openId}
          id={openId}
          onOpenChange={(o) => !o && setOpenId(null)}
          onChanged={() => refetch()}
        />
      )}
    </div>
  );
}
