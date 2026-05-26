"use client";

import type { ClientTicketListItem } from "@/actions/client-tickets";

interface Props {
  projectId: string;
  tickets: ClientTicketListItem[];
  onChanged: (next: ClientTicketListItem[]) => void;
}

// Stub — implemented in T10.
export function ClientTicketList(_props: Props) {
  return null;
}
