"use client";

// The Clients tab of the portal's Content page: 12 weeks of published posts, then one row per client
// on Blog & Social. A row opens in place (ContentClientPanel); with one client it starts open. Settings
// opens the client's settings (also opened by ?settings=<id>); Run now writes the client's next post. A team ADMIN / MANAGER (host "team") gets the team's Blog
// settings sheet on the team actions, so the team-only settings (cadence, Make due now, design,
// connections) really save; everyone else gets the portal sheet, which takes the agency's fields only.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runPortalContentNow } from "@/actions/portal-tools/content";
import { BlogPostPanel } from "@/components/tools/content/BlogPostPanel";
import { ChooseIdeasDialog } from "@/components/tools/content/ChooseIdeasDialog";
import { BlogSettingsSheet } from "@/components/automations/BlogSettingsSheet";
import type { ContentHost } from "@/components/tools/content/content-actions";
import type { ContentInsights, ContentKind } from "@/lib/tool-pages/content-insights";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ActivityChart, count, type ActivityKind } from "../ActivityChart";
import { RowSettingsButton, StateDot } from "../opened-row";
import { formatRunTime, ToolClientsTable, type ToolColumn } from "../ToolClientsTable";
import { ContentClientPanel } from "./ContentClientPanel";
import { ContentClientSheet } from "./ContentClientSheet";
import { portalBlogPostActions, portalChooserActions } from "./portal-content-actions";

const KINDS: ActivityKind<ContentKind>[] = [
  { key: "blog", one: "blog post", many: "blog posts", label: "Blog posts" },
  { key: "social", one: "social post", many: "social posts", label: "Social posts" },
];

type Open = { clientAccountId: string; businessName: string };

export function ContentClientsTab({
  paged,
  insights,
  canWrite,
  canRunNow,
  host,
  openSettings,
  notOn = 0,
}: {
  paged: Paged<ToolClientRow>;
  insights?: ContentInsights;
  canWrite: boolean;
  canRunNow: boolean;
  host: ContentHost;
  /** A client id from ?settings=, opened on load when it is one of these rows. */
  openSettings?: string;
  /** How many of the agency's clients aren't on Content (the table lists only those that are). */
  notOn?: number;
}) {
  const router = useRouter();
  const first = openSettings ? paged.items.find((r) => r.clientAccountId === openSettings) : undefined;
  const [open, setOpen] = useState<Open | null>(first ? { clientAccountId: first.clientAccountId, businessName: first.businessName } : null);
  const [item, setItem] = useState<{ kind: "post" | "ideas"; id: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(paged.items.length === 1 ? paged.items[0].clientAccountId : null);
  const of = (row: ToolClientRow) => insights?.byClient[row.clientAccountId];
  const settings = (row: ToolClientRow) => setOpen({ clientAccountId: row.clientAccountId, businessName: row.businessName });
  const waiting = Object.values(insights?.byClient ?? {}).reduce((n, i) => n + i.waiting, 0);

  const columns: ToolColumn[] = [
    {
      key: "published",
      label: "Published, 12 weeks",
      sortValue: (row) => of(row)?.published ?? null,
      // Hidden by the table's own width, not the screen's: the sidebar takes part of the screen.
      className: "hidden whitespace-nowrap @2xl:table-cell",
      cell: (row) => {
        const n = of(row)?.published ?? 0;
        return <span className={n > 0 ? "font-semibold tabular-nums text-foreground" : "tabular-nums text-muted-foreground"}>{n}</span>;
      },
    },
    {
      key: "waiting",
      label: "To review",
      sortValue: (row) => of(row)?.waiting ?? null,
      className: "hidden whitespace-nowrap @min-[915px]:table-cell",
      cell: (row) => {
        const n = of(row)?.waiting ?? 0;
        return n === 0 ? <span className="text-muted-foreground">-</span> : (
          <Link href="/portal/tools/content?tab=review" className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <StateDot tone="warn">{n} waiting</StateDot>
          </Link>
        );
      },
    },
    {
      key: "next",
      label: "Next post",
      sortValue: (row) => (row.next ? -Date.parse(row.next) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[1070px]:table-cell",
      cell: (row) => (row.status === "setup" ? "-" : row.next ? formatRunTime(row.next) : "On the next run"),
    },
  ];

  async function runNow(clientAccountId: string) {
    try {
      const res = await runPortalContentNow(clientAccountId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Writing the next post. It will show in To review when it's ready.");
      router.refresh();
    } catch {
      toast.error(portalErrorText("other"));
    }
  }

  return (
    <div className="space-y-4">
      {insights ? (
        <ActivityChart
          buckets={insights.weeks}
          kinds={KINDS}
          one="post"
          many="posts"
          unit="week"
          suffix="published in the last 12 weeks"
          idle={waiting > 0 ? `${count(waiting, "draft or idea list is", "drafts and idea lists are")} waiting in To review` : undefined}
        />
      ) : null}
      <ToolClientsTable
        rows={paged.items}
        columns={columns}
        canWrite={canWrite}
        canRunNow={canRunNow}
        note={notOn > 0 ? `${notOn} more ${notOn === 1 ? "client isn't" : "clients aren't"} using Content.` : undefined}
        onRunNow={runNow}
        onOpen={(row) => setExpanded((cur) => (cur === row.clientAccountId ? null : row.clientAccountId))}
        opensInPlace
        expandedKey={expanded}
        renderExpanded={(row) => {
          const insight = of(row);
          return insight ? (
            <ContentClientPanel
              row={row}
              insight={insight}
              canWrite={canWrite}
              onSettings={() => settings(row)}
              onPost={(id) => setItem({ kind: "post", id })}
              onIdeas={(id) => setItem({ kind: "ideas", id })}
            />
          ) : null;
        }}
        fixLink={false}
        settingsButton={false}
        rowActions={(row) => <RowSettingsButton name={row.businessName} onClick={() => settings(row)} />}
      />
      {item?.kind === "post" ? (
        <BlogPostPanel
          key={item.id}
          id={item.id}
          actions={portalBlogPostActions}
          host={host}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && setItem(null)}
          onChanged={() => router.refresh()}
        />
      ) : null}
      {item?.kind === "ideas" ? (
        <ChooseIdeasDialog
          key={item.id}
          researchId={item.id}
          details
          actions={portalChooserActions}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && setItem(null)}
          onDone={() => router.refresh()}
        />
      ) : null}
      {open && host === "team" ? (
        <BlogSettingsSheet
          key={open.clientAccountId}
          clientAccountId={open.clientAccountId}
          clientName={open.businessName}
          scheduled
          open
          onOpenChange={(o) => {
            if (!o) {
              setOpen(null);
              router.refresh();
            }
          }}
        />
      ) : null}
      {open && host === "portal" ? (
        <ContentClientSheet
          key={open.clientAccountId}
          clientAccountId={open.clientAccountId}
          clientName={open.businessName}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && setOpen(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
