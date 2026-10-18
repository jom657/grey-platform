"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Pencil, Sparkles, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { findClientServicesWithAi, getClientServiceList, saveClientServiceList } from "@/actions/photos";

const SOURCE: Record<string, string> = {
  onboarding: "from the onboarding form",
  website: "from the client's website",
  ai: "suggested by AI",
};

/**
 * "Services we perform" for one client (AI Context). Empty → an attention card
 * with Find with AI / Enter manually. Filled → the list with an Edit link (or
 * nothing, with `hideWhenFilled`). Photos are named with these and blog keywords
 * must fit one; they're looked up only once. `onList` reports the list as loaded/saved.
 */
export function ClientServicesCard({
  clientId,
  onSaved,
  hideWhenFilled,
  onList,
}: {
  clientId: string;
  onSaved?: () => void;
  hideWhenFilled?: boolean;
  onList?: (services: string[]) => void;
}) {
  const [services, setList] = useState<string[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [finding, startFinding] = useTransition();
  const [saving, startSaving] = useTransition();

  const setServices = (s: string[]) => {
    setList(s);
    onList?.(s);
  };

  useEffect(() => {
    let live = true;
    getClientServiceList(clientId).then((s) => {
      if (!live) return;
      setList(s);
      onList?.(s);
    });
    return () => {
      live = false;
    };
  }, [clientId, onList]);

  function findWithAi() {
    startFinding(async () => {
      try {
        const res = await findClientServicesWithAi(clientId);
        if (!res.ok) return void toast.error(res.error);
        setServices(res.services);
        toast.success(
          `${res.services.length} services saved to AI Context, ${SOURCE[res.source] ?? res.source}.${hideWhenFilled ? "" : " Check them below."}`
        );
        onSaved?.();
      } catch {
        toast.error("Couldn't reach the server. Try again.");
      }
    });
  }

  function save() {
    startSaving(async () => {
      try {
        const res = await saveClientServiceList(clientId, draft);
        if (!res.ok) return void toast.error(res.error);
        setServices(res.services);
        setEditing(false);
        toast.success("Services saved to AI Context");
        onSaved?.();
      } catch {
        toast.error("Couldn't save. Try again.");
      }
    });
  }

  function startEdit() {
    setDraft((services ?? []).join("\n"));
    setEditing(true);
  }

  if (services === null) return null;

  const editor = (
    <div className="space-y-2">
      <Textarea
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={6}
        placeholder={"One service per line, e.g.\nWhole House Water Filter Installation\nWater Heater Replacement\nDrain Cleaning"}
        className="text-[13px] leading-relaxed"
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditing(false)} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" onClick={save} disabled={saving || !draft.trim()}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save to AI Context
        </Button>
      </div>
    </div>
  );

  if (services.length === 0) {
    return (
      <div className="rounded-2xl bg-amber-500/10 p-4 ring-1 ring-inset ring-amber-500/25 space-y-3">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">No services for this client yet</p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground leading-relaxed">
              We checked the onboarding form and AI Context. Photos are named after the jobs this client does (like
              &ldquo;Water Heater Replacement&rdquo;) and blog keywords must fit one, so runs stop until there&apos;s a list.
              This is done once.
            </p>
          </div>
        </div>
        {editing ? (
          editor
        ) : (
          <div className="flex flex-wrap gap-2 pl-7">
            <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" onClick={findWithAi} disabled={finding}>
              {finding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {finding ? "Reading the website, up to a minute…" : "Find with AI"}
            </Button>
            <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={startEdit} disabled={finding}>
              <Pencil className="h-3.5 w-3.5" />
              Enter manually
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (hideWhenFilled && !editing) return null;

  return (
    <div className="rounded-2xl border border-border/60 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
        <p className="text-[12px] font-semibold">Services we perform</p>
        <span className="text-[11px] text-muted-foreground">AI Context · names photos, scopes blog keywords</span>
        {!editing && (
          <button type="button" onClick={startEdit} className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
            <Pencil className="h-3 w-3" />
            Edit
          </button>
        )}
      </div>
      {editing ? (
        editor
      ) : (
        <div className="flex flex-wrap gap-1">
          {services.map((s) => (
            <span key={s} className="rounded-md bg-muted/70 px-2 py-0.5 text-[11.5px]">
              {s}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
