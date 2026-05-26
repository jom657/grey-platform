"use client";

import { useEffect, useState } from "react";
import { Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClientRequestForm } from "./ClientRequestForm";
import { ClientTicketList } from "./ClientTicketList";
import { TeamTicketList } from "./TeamTicketList";
import type { ClientTicketListItem } from "@/actions/client-tickets";

interface Props {
  projectId: string;
  isClientUser: boolean;
  initialTickets: ClientTicketListItem[];
  // Monotonically-increasing counter from the project header CTA. Every
  // increment opens the submission form. 0 = never opened externally.
  openFormSignal?: number;
}

export function RequestsTab({ projectId, isClientUser, initialTickets, openFormSignal = 0 }: Props) {
  const [formOpen, setFormOpen] = useState(false);
  const [tickets, setTickets] = useState(initialTickets);

  useEffect(() => {
    if (openFormSignal > 0 && isClientUser) setFormOpen(true);
  }, [openFormSignal, isClientUser]);

  return (
    <div className="px-3 py-6 md:px-6">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20 flex items-center justify-center">
            <Inbox className="h-4 w-4 text-primary" />
          </div>
          <div>
            <h2 className="text-base font-semibold">
              {isClientUser ? "My Requests" : "Client Requests"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isClientUser
                ? "Submit a request and track its status. The team is notified instantly."
                : "Tickets submitted by clients on this project."}
            </p>
          </div>
        </div>
        {isClientUser && (
          <Button onClick={() => setFormOpen(true)} className="gap-1.5">
            <Inbox className="h-4 w-4" />
            New request
          </Button>
        )}
      </div>

      {isClientUser ? (
        <ClientTicketList projectId={projectId} tickets={tickets} onChanged={setTickets} />
      ) : (
        <TeamTicketList projectId={projectId} tickets={tickets} />
      )}

      {isClientUser && (
        <ClientRequestForm
          projectId={projectId}
          open={formOpen}
          onOpenChange={setFormOpen}
          onSubmitted={(t) => setTickets((cur) => [t, ...cur])}
        />
      )}
    </div>
  );
}
