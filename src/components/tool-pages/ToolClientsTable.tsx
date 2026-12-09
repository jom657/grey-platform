"use client";

import Link from "next/link";
import { useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Paged, ToolClientRow } from "@/lib/tool-pages/types";
import { ToolStatusChip } from "./ToolStatusChip";

type Props = {
  rows: ToolClientRow[];
  paged: Pick<Paged<unknown>, "page" | "pages" | "total">;
  canWrite: boolean;
  canRunNow: boolean;
  /** Gets the client id and the row (a tool with one row per account reads `row.rowKey`). */
  onRunNow?: (clientAccountId: string, row: ToolClientRow) => Promise<void> | void;
  /** Makes the client name a button, e.g. to open the client's settings. */
  onOpen?: (row: ToolClientRow) => void;
  renderMode?: (row: ToolClientRow) => ReactNode;
  /** Shown above the empty text, e.g. an Add clients button. */
  emptyAction?: ReactNode;
  /** Extra links or buttons at the start of a row's actions, e.g. a Leads link. */
  rowActions?: (row: ToolClientRow) => ReactNode;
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

export function ToolClientsTable({ rows, paged, canWrite, canRunNow, onRunNow, onOpen, renderMode, emptyAction, rowActions }: Props) {
  const [pending, start] = useTransition();

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-card p-6">
        <p className="text-sm text-muted-foreground">No clients use this tool yet.</p>
        {canWrite ? emptyAction : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Client</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last</TableHead>
              <TableHead>Next</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.rowKey ?? r.clientAccountId}>
                <TableCell className="font-medium text-foreground">
                  {onOpen ? (
                    <button type="button" className="text-left hover:text-primary hover:underline" onClick={() => onOpen(r)}>
                      {r.businessName}
                    </button>
                  ) : (
                    r.businessName
                  )}
                </TableCell>
                <TableCell><ToolStatusChip status={r.status} problem={r.problem} /></TableCell>
                <TableCell className="text-muted-foreground">{fmt(r.last)}</TableCell>
                <TableCell className="text-muted-foreground">{fmt(r.next)}</TableCell>
                <TableCell className="text-muted-foreground">{renderMode ? renderMode(r) : r.mode}</TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-2">
                    {rowActions ? rowActions(r) : null}
                    {r.fixHref ? (
                      <Link href={r.fixHref} className="text-sm font-medium text-primary hover:underline">Fix</Link>
                    ) : null}
                    {canWrite && canRunNow && onRunNow ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending || r.status === "problem" || r.status === "setup"}
                        onClick={() => start(async () => { await onRunNow(r.clientAccountId, r); })}
                      >
                        Run now
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {paged.pages > 1 ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>Page {paged.page} of {paged.pages} ({paged.total} clients)</span>
          <div className="flex gap-2">
            {paged.page > 1 ? (
              <Link className="text-primary hover:underline" href={`?tab=clients&page=${paged.page - 1}`}>Previous</Link>
            ) : null}
            {paged.page < paged.pages ? (
              <Link className="text-primary hover:underline" href={`?tab=clients&page=${paged.page + 1}`}>Next</Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
