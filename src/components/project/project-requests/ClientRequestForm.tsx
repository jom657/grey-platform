"use client";

import type { ClientTicketListItem } from "@/actions/client-tickets";

interface Props {
  projectId: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onSubmitted: (t: ClientTicketListItem) => void;
}

// Stub — implemented in T9.
export function ClientRequestForm(_props: Props) {
  return null;
}
