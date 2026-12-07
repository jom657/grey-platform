"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { createPortalSubproject } from "@/actions/portal-projects";
import { reportResult } from "@/components/portal/tasks/portal-board-actions";

/** The inline "new sub-project" form. `onDone` gets the new id, or null when cancelled. */
export function NewSubprojectForm({ clientId, onDone }: { clientId: string; onDone: (id: string | null) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card p-3 sm:flex-row sm:items-center"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        const res = await createPortalSubproject(clientId, name.trim());
        setBusy(false);
        if (reportResult(res) && res.ok) onDone(res.id);
      }}
    >
      <Input
        autoFocus
        aria-label="Sub-project name"
        placeholder="Sub-project name, e.g. Website"
        className="min-h-[44px] sm:max-w-xs"
        value={name}
        maxLength={80}
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onDone(null)}
      />
      <div className="flex gap-2">
        <Button type="submit" className="min-h-[44px]" disabled={busy || !name.trim()}>
          Add sub-project
        </Button>
        <Button type="button" variant="ghost" className="min-h-[44px]" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
