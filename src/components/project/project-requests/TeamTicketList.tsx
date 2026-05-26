"use client";

import { useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ExternalLink, MessageSquare, Paperclip, LayoutList, KanbanSquare } from "lucide-react";
import { CategoryBadge, UrgencyPill, StatusPill } from "./ticket-shared";
import type { ClientTicketListItem } from "@/actions/client-tickets";

interface Props {
  projectId: string;
  tickets: ClientTicketListItem[];
}

const COLUMN_ORDER = ["New", "In Review", "In Progress", "Done"] as const;

export function TeamTicketList({ projectId, tickets }: Props) {
  const [mode, setMode] = useState<"list" | "board">("list");

  if (tickets.length === 0) {
    return (
      <div className="text-center text-sm text-muted-foreground py-16 border border-dashed rounded-2xl">
        No client requests yet.
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex rounded-md border overflow-hidden">
          <button
            onClick={() => setMode("list")}
            className={`px-3 py-1.5 text-sm flex items-center gap-1.5 ${
              mode === "list" ? "bg-primary/10 text-primary" : "bg-background hover:bg-muted/60"
            }`}
          >
            <LayoutList className="h-4 w-4" /> List
          </button>
          <button
            onClick={() => setMode("board")}
            className={`px-3 py-1.5 text-sm flex items-center gap-1.5 border-l ${
              mode === "board" ? "bg-primary/10 text-primary" : "bg-background hover:bg-muted/60"
            }`}
          >
            <KanbanSquare className="h-4 w-4" /> Board
          </button>
        </div>
        <Link
          href={`/projects/${projectId}?tab=boards`}
          className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          Open in Board tab <ExternalLink className="h-3 w-3" />
        </Link>
      </div>

      {mode === "list" ? (
        <ul className="space-y-2">
          {tickets.map((t) => (
            <li key={t.id}>
              <Link
                href={`/projects/${projectId}?tab=boards&task=${t.id}`}
                className="block px-4 py-3 rounded-xl border border-border/60 hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium truncate flex-1">{t.title}</span>
                  <CategoryBadge category={t.category} />
                  <UrgencyPill priority={t.priority as "LOW" | "MEDIUM" | "HIGH"} />
                  <StatusPill columnName={t.columnName} />
                </div>
                <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3">
                  <span>{formatDistanceToNow(new Date(t.createdAt), { addSuffix: true })}</span>
                  {t.commentCount > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3 w-3" /> {t.commentCount}
                    </span>
                  )}
                  {t.attachmentCount > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Paperclip className="h-3 w-3" /> {t.attachmentCount}
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {COLUMN_ORDER.map((col) => {
            const colTickets = tickets.filter((t) => t.columnName === col);
            return (
              <div key={col} className="rounded-xl border border-border/60 p-3 min-h-32">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {col}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">{colTickets.length}</span>
                </div>
                <ul className="space-y-2">
                  {colTickets.map((t) => (
                    <li key={t.id}>
                      <Link
                        href={`/projects/${projectId}?tab=boards&task=${t.id}`}
                        className="block px-3 py-2 rounded-lg bg-background hover:bg-muted/60 border border-border/50"
                      >
                        <div className="text-sm font-medium truncate">{t.title}</div>
                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                          <CategoryBadge category={t.category} />
                          <UrgencyPill priority={t.priority as "LOW" | "MEDIUM" | "HIGH"} />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
