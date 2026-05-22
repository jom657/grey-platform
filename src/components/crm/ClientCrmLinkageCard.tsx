"use client";

// "Connected CRM" sidebar card on the AI Agents Client Settings page.
// Tiny wrapper around CrmLocationPicker that knows about the client
// scope — the page mounts this without needing to thread the action
// through props.

import { useState } from "react";
import { setClientGhlLocation } from "@/actions/crm";
import { CrmLocationPicker } from "./CrmLocationPicker";

type Props = {
  clientId: string;
  initialLocationId: string | null;
  initialLocationName: string | null;
};

export function ClientCrmLinkageCard({
  clientId,
  initialLocationId,
  initialLocationName,
}: Props) {
  // Local optimistic state so the picker label updates immediately on
  // selection without waiting for a router refresh. The server action
  // revalidates the page so this state resyncs on the next nav.
  const [locationId, setLocationId] = useState(initialLocationId);
  const [locationName, setLocationName] = useState(initialLocationName);

  return (
    <CrmLocationPicker
      currentLocationId={locationId}
      currentLocationName={locationName}
      onSelect={async (next) => {
        await setClientGhlLocation(clientId, next);
        setLocationId(next);
        // We don't know the name client-side without re-querying. Clear
        // it on link (picker falls back to locationId), keep it on
        // unlink (cleared anyway because next === null).
        setLocationName(null);
      }}
    />
  );
}
