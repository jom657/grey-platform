"use client";

// The shared Clients tab: how many clients are on or off, search, status filter, sorting, a switch per
// row and Run now. It holds every client, so searching, filtering and paging never wait for the server.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Loader2, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  countByStatus,
  filterRows,
  keepOrder,
  rowKeyOf,
  sortRows,
  type Sort,
  type SortKey,
  type StatusFilter,
} from "@/lib/tool-pages/client-list";
import { PAGE_SIZE, portalErrorText, type ToolClientRow } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";
import { ClientSearch } from "./ClientSearch";
import { ClientStatusFilter } from "./ClientStatusFilter";
import { ToolStatusChip } from "./ToolStatusChip";

/** The on/off switch of a row. Saves at once; the toast has Undo. */
export type RowSwitch = {
  /** What it switches, for screen readers and the toast, e.g. "Auto-reply". */
  label: string;
  /** Default: on and problem rows are on. */
  isOn?: (row: ToolClientRow) => boolean;
  /** Default: every row but one that still needs setup. */
  canSwitch?: (row: ToolClientRow) => boolean;
  save: (row: ToolClientRow, on: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** A second line in the toast after switching on, e.g. what to choose next. */
  onHint?: string;
};

type Props = {
  rows: ToolClientRow[];
  canWrite: boolean;
  canRunNow: boolean;
  /** Gets the client id and the row (a tool with one row per account reads `row.rowKey`). */
  onRunNow?: (clientAccountId: string, row: ToolClientRow) => Promise<void> | void;
  /** Opens the client: its name, the row and the Settings button do this. */
  onOpen?: (row: ToolClientRow) => void;
  /** False when the page has its own open button (Map grids). */
  settingsButton?: boolean;
  rowSwitch?: RowSwitch;
  renderMode?: (row: ToolClientRow) => ReactNode;
  /** Shown above the empty text. */
  emptyAction?: ReactNode;
  /** Extra links or buttons at the start of a row's actions, e.g. a Leads link. */
  rowActions?: (row: ToolClientRow) => ReactNode;
  /** The row (by key) that shows `renderExpanded` right under it. */
  expandedKey?: string | null;
  renderExpanded?: (row: ToolClientRow) => ReactNode;
  /** A line about clients the table doesn't list. */
  note?: string;
};

function fmt(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  // A plain text such as "Every 10 min" is shown as it is.
  if (Number.isNaN(d.getTime())) return iso;
  // Fixed time zone so server and browser render the same text.
  const when = d.toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when} UTC`;
}

function SortHead({ label, k, sort, onSort, className }: {
  label: string;
  k: SortKey;
  sort: Sort | null;
  onSort: (k: SortKey) => void;
  className?: string;
}) {
  const active = sort?.key === k;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className} aria-sort={!active ? "none" : sort.dir === "asc" ? "ascending" : "descending"}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cn(
          "group/sort -mx-1.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-1 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "text-foreground",
        )}
      >
        {label}
        <Icon aria-hidden className={cn("size-3.5", !active && "opacity-40 group-hover/sort:opacity-100")} />
      </button>
    </TableHead>
  );
}

const without = <T,>(m: ReadonlyMap<string, T>, key: string) => {
  const n = new Map(m);
  n.delete(key);
  return n;
};

export function ToolClientsTable({
  rows,
  canWrite,
  canRunNow,
  onRunNow,
  onOpen,
  settingsButton = true,
  rowSwitch,
  renderMode,
  emptyAction,
  rowActions,
  expandedKey,
  renderExpanded,
  note,
}: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(1);
  const [order] = useState(() => new Map(rows.map((r, i) => [rowKeyOf(r), i])));
  const [running, setRunning] = useState<ReadonlyMap<string, true>>(new Map());
  // Rows being switched, with the value they are switching to.
  const [switching, setSwitching] = useState<ReadonlyMap<string, boolean>>(new Map());

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-6">
        <p className="text-sm text-muted-foreground">No clients use this tool yet.</p>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {canWrite ? emptyAction : null}
      </div>
    );
  }

  const found = filterRows(rows, query, status);
  const sorted = sort ? sortRows(found, sort) : keepOrder(found, order);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const at = Math.min(page, pages);
  const visible = sorted.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE);
  const narrowed = query.trim() !== "" || status !== "all";
  const columns = 6;

  const search = (v: string) => { setQuery(v); setPage(1); };
  const filter = (v: StatusFilter) => { setStatus(v); setPage(1); };
  // First click sorts A to Z (dates: newest or soonest first), the second flips it, the third goes back.
  const sortBy = (key: SortKey) => {
    const first = key === "last" ? "desc" : "asc";
    setSort((s) => (s?.key !== key ? { key, dir: first } : s.dir === first ? { key, dir: first === "asc" ? "desc" : "asc" } : null));
    setPage(1);
  };

  async function run(row: ToolClientRow) {
    const key = rowKeyOf(row);
    setRunning((m) => new Map(m).set(key, true));
    try {
      await onRunNow?.(row.clientAccountId, row);
    } finally {
      setRunning((m) => without(m, key));
    }
  }

  async function flip(row: ToolClientRow, on: boolean, undo = false) {
    if (!rowSwitch) return;
    const key = rowKeyOf(row);
    setSwitching((m) => new Map(m).set(key, on));
    try {
      const res = await rowSwitch.save(row, on);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`${rowSwitch.label} is ${on ? "on" : "off"} for ${row.businessName}`, {
        description: on && !undo ? rowSwitch.onHint : undefined,
        action: undo ? undefined : { label: "Undo", onClick: () => void flip(row, !on, true) },
      });
      router.refresh();
    } catch {
      toast.error(portalErrorText("other"));
    } finally {
      setSwitching((m) => without(m, key));
    }
  }

  const openFromRow = (e: MouseEvent, row: ToolClientRow) => {
    if (!onOpen || (e.target as HTMLElement).closest("a,button,label,input,[role=switch]")) return;
    if (window.getSelection()?.toString()) return; // selecting text isn't a click
    onOpen(row);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-2xl border border-border bg-card p-4">
        <ClientStatusFilter counts={countByStatus(rows)} value={status} onChange={filter} note={note}>
          <ClientSearch value={query} onChange={search} className="w-full lg:ml-auto lg:w-80" />
        </ClientStatusFilter>
      </div>
      <p className="sr-only" role="status">{narrowed ? `${sorted.length} of ${rows.length} clients shown` : ""}</p>

      {sorted.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-6">
          <p className="text-sm text-foreground">
            {query.trim() ? `No clients match "${query.trim()}"${status === "all" ? "" : " with this status"}.` : "No clients have this status."}
          </p>
          <Button size="sm" variant="outline" onClick={() => { search(""); filter("all"); }}>Show all clients</Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <SortHead label="Client" k="name" sort={sort} onSort={sortBy} />
                <SortHead label="Status" k="status" sort={sort} onSort={sortBy} />
                <SortHead label="Last activity" k="last" sort={sort} onSort={sortBy} className="hidden md:table-cell" />
                <SortHead label="Next run" k="next" sort={sort} onSort={sortBy} className="hidden md:table-cell" />
                <TableHead className="hidden lg:table-cell"><span className="normal-case tracking-normal">Mode</span></TableHead>
                <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => {
                const key = rowKeyOf(r);
                const target = switching.get(key);
                const on = target ?? (rowSwitch?.isOn ? rowSwitch.isOn(r) : r.status === "on" || r.status === "problem");
                const hasSwitch = !!rowSwitch && canWrite && (rowSwitch.canSwitch ? rowSwitch.canSwitch(r) : r.status !== "setup");
                const expanded = !!renderExpanded && expandedKey === key;
                return (
                  <Fragment key={key}>
                    <TableRow className={cn(onOpen && "cursor-pointer", expanded && "bg-muted/50")} onClick={(e) => openFromRow(e, r)}>
                      <TableCell className="font-medium text-foreground lg:min-w-60">
                        {onOpen ? (
                          <button
                            type="button"
                            className="rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => onOpen(r)}
                          >
                            {r.businessName}
                          </button>
                        ) : (
                          r.businessName
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          {rowSwitch && canWrite ? (
                            // Rows without a switch keep its space, so the chips line up.
                            <span className="inline-flex w-8 shrink-0">
                              {hasSwitch ? (
                                <Switch
                                  checked={on}
                                  disabled={target !== undefined}
                                  aria-label={`${rowSwitch.label} for ${r.businessName}`}
                                  onCheckedChange={(v) => void flip(r, v)}
                                  className="data-[state=checked]:bg-good"
                                />
                              ) : null}
                            </span>
                          ) : null}
                          <ToolStatusChip status={r.status} problem={r.problem} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{fmt(r.last)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{fmt(r.next)}</TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">{renderMode ? renderMode(r) : r.mode}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                          {rowActions ? rowActions(r) : null}
                          {r.fixHref ? (
                            <Link href={r.fixHref} className="text-sm font-medium text-primary hover:underline">Fix</Link>
                          ) : null}
                          {onOpen && settingsButton ? (
                            // On a phone the name opens the settings; the button would push the row past the screen.
                            <Button size="sm" variant="ghost" className="hidden sm:inline-flex" aria-label={`Settings for ${r.businessName}`} onClick={() => onOpen(r)}>
                              <Settings aria-hidden />Settings
                            </Button>
                          ) : null}
                          {canWrite && canRunNow && onRunNow ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={running.has(key) || r.status === "setup"}
                              title={r.status === "setup" ? "Finish this client's setup first" : undefined}
                              onClick={() => void run(r)}
                            >
                              {running.has(key) ? <><Loader2 aria-hidden className="animate-spin" />Running</> : "Run now"}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                    {expanded ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={columns} className="bg-muted/30">{renderExpanded(r)}</TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {pages > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm text-muted-foreground">
          <span>Page {at} of {pages} ({sorted.length} clients)</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={at === 1} onClick={() => setPage(at - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={at === pages} onClick={() => setPage(at + 1)}>Next</Button>
          </div>
        </nav>
      ) : null}
    </div>
  );
}
