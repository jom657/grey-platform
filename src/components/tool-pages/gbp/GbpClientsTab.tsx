"use client";

// The Clients tab of the portal's Business Profile page: 30 days of new reviews, then the shared clients
// table. A row opens in place (GbpClientPanel); with one client it starts open. Settings opens the sheet
// and Run now fetches the client's new reviews.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalGbpNow, savePortalGbpSettings } from "@/actions/portal-tools/gbp";
import type { GbpInsights, GbpReviewKind } from "@/lib/tool-pages/gbp-insights";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ActivityChart, count, type ActivityKind } from "../ActivityChart";
import { RowSettingsButton, StateDot } from "../opened-row";
import { formatRunTime, ToolClientsTable, type ToolColumn } from "../ToolClientsTable";
import { GbpClientPanel } from "./GbpClientPanel";
import { GbpClientSettingsSheet } from "./GbpClientSettingsSheet";
import type { GbpHost } from "./gbp-ui";

const KINDS: ActivityKind<GbpReviewKind>[] = [
  { key: "good", one: "with 4 or 5 stars", many: "with 4 or 5 stars", label: "4 and 5 stars" },
  { key: "low", one: "with 1 to 3 stars", many: "with 1 to 3 stars", label: "1 to 3 stars" },
];

export function GbpClientsTab({ paged, insights, canWrite, canRunNow, host }: {
  paged: Paged<ToolClientRow>;
  insights?: GbpInsights;
  canWrite: boolean;
  canRunNow: boolean;
  host: GbpHost;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<{ id: string; businessName: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(paged.items.length === 1 ? paged.items[0].clientAccountId : null);
  const of = (row: ToolClientRow) => insights?.byClient[row.clientAccountId];
  const settings = (row: ToolClientRow) => setOpen({ id: row.clientAccountId, businessName: row.businessName });
  const waiting = Object.values(insights?.byClient ?? {}).reduce((n, i) => n + i.waiting, 0);

  const columns: ToolColumn[] = [
    {
      key: "reviews",
      label: "New reviews, 30 days",
      sortValue: (row) => of(row)?.newReviews ?? null,
      // Hidden by the table's own width, not the screen's: the sidebar takes part of the screen.
      className: "hidden whitespace-nowrap @min-[740px]:table-cell",
      cell: (row) => {
        const n = of(row)?.newReviews ?? 0;
        return <span className={n > 0 ? "font-semibold tabular-nums text-foreground" : "tabular-nums text-muted-foreground"}>{n}</span>;
      },
    },
    {
      key: "waiting",
      label: "To approve",
      sortValue: (row) => of(row)?.waiting ?? null,
      className: "hidden whitespace-nowrap @min-[980px]:table-cell",
      cell: (row) => {
        const n = of(row)?.waiting ?? 0;
        return n === 0 ? <span className="text-muted-foreground">-</span> : (
          <Link href="/portal/tools/gbp?tab=review" className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <StateDot tone="warn">{n} waiting</StateDot>
          </Link>
        );
      },
    },
    {
      key: "next",
      label: "Next post",
      sortValue: (row) => (row.next ? -Date.parse(row.next) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[1135px]:table-cell",
      cell: (row) => formatRunTime(row.next),
    },
  ];

  async function runNow(clientAccountId: string) {
    try {
      const res = await runPortalGbpNow(clientAccountId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Checked for new reviews. Reply drafts follow within 15 minutes.");
      router.refresh();
    } catch {
      toast.error(portalErrorText("other"));
    }
  }

  return (
    <div className="space-y-4">
      {insights ? (
        <ActivityChart
          buckets={insights.days}
          kinds={KINDS}
          one="new review"
          many="new reviews"
          suffix="in the last 30 days"
          idle={waiting > 0 ? `${count(waiting, "reply or post is", "replies and posts are")} waiting for approval` : undefined}
        />
      ) : null}
      <ToolClientsTable
        rows={paged.items}
        columns={columns}
        canWrite={canWrite}
        canRunNow={canRunNow}
        onRunNow={runNow}
        rowSwitch={{
          label: "Business Profile",
          save: (row, on) => savePortalGbpSettings(row.clientAccountId, { enabled: on }),
          onHint: "Open Settings to choose replies, monitoring and posts.",
        }}
        onOpen={(row) => setExpanded((cur) => (cur === row.clientAccountId ? null : row.clientAccountId))}
        opensInPlace
        expandedKey={expanded}
        renderExpanded={(row) => {
          const insight = of(row);
          return insight ? <GbpClientPanel row={row} insight={insight} canWrite={canWrite} onSettings={() => settings(row)} /> : null;
        }}
        fixLink={false}
        settingsButton={false}
        rowActions={(row) => <RowSettingsButton name={row.businessName} onClick={() => settings(row)} />}
      />
      <GbpClientSettingsSheet client={open} onClose={() => setOpen(null)} host={host} readOnly={!canWrite} />
    </div>
  );
}
