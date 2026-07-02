"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, Link2, Link2Off, Loader2, Search, Unlink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  setClientAccountProject,
  type HubProjectOption,
} from "@/actions/clients";
import { LINK_CONFLICT_MARKER } from "@/lib/magnet/clients-admin-schema";
import { cn } from "@/lib/utils";

export function ProjectInlinePicker({
  clientAccountId,
  linkedProjectId,
  linkedProjectName,
  projectOptions,
  onChanged,
}: {
  clientAccountId: string;
  linkedProjectId: string | null;
  linkedProjectName: string | null;
  projectOptions: HubProjectOption[];
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  const [conflict, setConflict] = useState<{
    projectId: string;
    projectName: string;
    existingClientName: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projectOptions;
    return projectOptions.filter((o) => o.name.toLowerCase().includes(q));
  }, [projectOptions, filter]);

  const doLink = (projectId: string | null, reassign = false) => {
    startTransition(async () => {
      try {
        await setClientAccountProject(clientAccountId, projectId, { reassign });
        setOpen(false);
        setConflict(null);
        onChanged?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes(LINK_CONFLICT_MARKER)) {
          const target = projectOptions.find((p) => p.id === projectId);
          if (target && target.clientAccountId != null) {
            setConflict({
              projectId: target.id,
              projectName: target.name,
              existingClientName: target.clientBusinessName ?? "another client",
            });
            return;
          }
        }
        toast.error(msg || "Failed to update project link");
      }
    });
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={pending}
            title={
              linkedProjectName
                ? `Linked to ${linkedProjectName}`
                : "Link a project"
            }
            className={cn(
              "h-8 w-8 rounded-full ring-1 ring-inset transition-colors",
              linkedProjectName
                ? "bg-emerald-500/15 ring-emerald-500/35 text-emerald-400 hover:bg-emerald-500/25"
                : "bg-muted/15 ring-muted-foreground/15 text-muted-foreground/50 hover:text-foreground hover:bg-muted/30"
            )}
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : linkedProjectName ? (
              <Link2 className="h-3.5 w-3.5" />
            ) : (
              <Link2Off className="h-3.5 w-3.5" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[280px] p-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search projects…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
          <div className="max-h-[240px] overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
                No matches
              </p>
            )}
            {filtered.map((o) => {
              const selected = o.id === linkedProjectId;
              const linkedElsewhere =
                o.clientAccountId != null &&
                o.clientAccountId !== clientAccountId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => doLink(o.id)}
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-muted/60 transition-colors",
                    selected && "bg-primary/8"
                  )}
                  disabled={pending}
                >
                  <Check
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      selected ? "text-primary" : "text-transparent"
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{o.name}</p>
                    {linkedElsewhere && (
                      <p className="text-[11px] text-amber-500 truncate">
                        Currently linked to {o.clientBusinessName ?? "another client"}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          {linkedProjectId != null && (
            <div className="border-t border-border/60 px-2 py-1.5">
              <button
                type="button"
                onClick={() => doLink(null)}
                disabled={pending}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground hover:text-rose-500 hover:bg-rose-500/8 rounded-md transition-colors"
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>

      <AlertDialog
        open={conflict !== null}
        onOpenChange={(o) => !o && setConflict(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reassign project link?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-medium">{conflict?.projectName}</span> is
              currently linked to {conflict?.existingClientName}. Reassigning it
              to this client will clear that previous link.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (conflict) doLink(conflict.projectId, true);
              }}
              disabled={pending}
            >
              Reassign
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
