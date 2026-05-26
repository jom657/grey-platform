"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Inbox, MessageSquare, Paperclip } from "lucide-react";
import { CategoryBadge, UrgencyPill, StatusPill } from "./ticket-shared";
import { ClientTicketDetail } from "./ClientTicketDetail";
import { listMyClientTickets, type ClientTicketListItem } from "@/actions/client-tickets";

interface Props {
  projectId: string;
  tickets: ClientTicketListItem[];
  onChanged: (next: ClientTicketListItem[]) => void;
}

export function ClientTicketList({ projectId, tickets, onChanged }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);

  if (tickets.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-16 px-4 border border-dashed rounded-2xl">
        <div className="h-12 w-12 rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20 flex items-center justify-center mb-4">
          <Inbox className="h-5 w-5 text-primary" />
        </div>
        <h3 className="text-base font-semibold">Submit your first request</h3>
        <p className="text-sm text-muted-foreground mt-1 max-w-sm">
          Tell the team what you need — a feature, a bug, a content change. The team is notified the moment you submit.
        </p>
      </div>
    );
  }

  return (
    <>
      <ul className="space-y-2">
        {tickets.map((t) => (
          <li key={t.id}>
            <button
              onClick={() => setOpenId(t.id)}
              className="w-full text-left flex items-center gap-3 px-4 py-3 rounded-xl border border-border/60 hover:bg-muted/40 transition-colors"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium truncate">{t.title}</span>
                  <CategoryBadge category={t.category} />
                  <UrgencyPill priority={t.priority as "LOW" | "MEDIUM" | "HIGH"} />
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
              </div>
              <StatusPill columnName={t.columnName} />
            </button>
          </li>
        ))}
      </ul>

      {openId && (
        <ClientTicketDetail
          projectId={projectId}
          taskId={openId}
          open={!!openId}
          onOpenChange={(next) => {
            if (!next) setOpenId(null);
          }}
          onMutated={async () => {
            const fresh = await listMyClientTickets(projectId);
            onChanged(fresh);
          }}
        />
      )}
    </>
  );
}
