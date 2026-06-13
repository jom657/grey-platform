"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, Loader2, Search, UserX } from "lucide-react";
import { toast } from "sonner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import {
  bulkAssignTasks,
  listUsersForBulkAssign,
} from "@/actions/tasks";

interface Props {
  taskIds: string[];
  trigger: React.ReactNode;
  onApplied?: () => void;
}

interface UserOption {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

/**
 * Floating popover anchored to a trigger button. Lets admin/manager
 * pick one or more users to bulk-add as assignees on the selected
 * tasks. Includes an "Unassign all" footer link for the destructive
 * variant.
 *
 * Additive only — assignments are ADDED to existing assignees, never
 * replace them. To clear assignments, use the "Unassign all" link.
 */
export function BulkAssignPopover({ taskIds, trigger, onApplied }: Props) {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const taskCount = taskIds.length;

  // Lazy-load users when the popover opens. Reset selection each open.
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setQuery("");
    setSelectedIds(new Set());
    listUsersForBulkAssign()
      .then((rows) => setUsers(rows))
      .catch(() => toast.error("Failed to load users"))
      .finally(() => setLoading(false));
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name ?? "").toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q),
    );
  }, [users, query]);

  const toggleUser = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleApply = () => {
    if (selectedIds.size === 0) {
      toast.error("Pick at least one user");
      return;
    }
    const userIds = Array.from(selectedIds);
    startTransition(async () => {
      const result = await bulkAssignTasks(taskIds, userIds, "add");
      handleResult(result, "Assigned");
    });
  };

  const handleUnassignAll = () => {
    startTransition(async () => {
      const result = await bulkAssignTasks(taskIds, [], "unassignAll");
      handleResult(result, "Unassigned all");
    });
  };

  const handleResult = (
    result: { updatedCount: number; failedCount: number; failures: unknown[] },
    verb: string,
  ) => {
    if (result.updatedCount === 0) {
      toast.error("Nothing updated. All tasks failed.");
      return;
    }
    if (result.failedCount > 0) {
      toast.warning(
        `${verb} ${result.updatedCount} of ${result.updatedCount + result.failedCount} task${result.updatedCount + result.failedCount === 1 ? "" : "s"}. ${result.failedCount} failed.`,
      );
      // eslint-disable-next-line no-console
      console.warn("[bulkAssignTasks] failures:", result.failures);
    } else {
      toast.success(
        `${verb} on ${result.updatedCount} task${result.updatedCount === 1 ? "" : "s"}`,
      );
    }
    setOpen(false);
    onApplied?.();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="center"
        side="top"
        className="w-80 p-0"
        // Stop bubble so clicking inside doesn't close the floating bar.
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b px-3 py-2.5">
          <p className="text-sm font-medium">
            Add assignees to {taskCount} task{taskCount === 1 ? "" : "s"}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Adds picked users — existing assignees stay.
          </p>
        </div>

        <div className="border-b p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              placeholder="Search by name or email…"
              className="h-8 pl-8 text-sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={loading || pending}
            />
          </div>
        </div>

        <ScrollArea className="h-64">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading…
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {query.trim() ? "No users match." : "No users to assign."}
            </div>
          ) : (
            <ul className="p-1">
              {filtered.map((u) => {
                const checked = selectedIds.has(u.id);
                return (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => toggleUser(u.id)}
                      disabled={pending}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50"
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          checked
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" strokeWidth={3} />}
                      </span>
                      <UserAvatar
                        id={u.id}
                        name={u.name}
                        image={u.image}
                        className="h-5 w-5"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {u.name ?? u.email}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>

        <div className="flex items-center justify-between gap-2 border-t p-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={handleUnassignAll}
            disabled={pending || loading}
          >
            <UserX className="mr-1.5 h-3.5 w-3.5" />
            Unassign all
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleApply}
            disabled={pending || loading || selectedIds.size === 0}
          >
            {pending ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Assigning…
              </>
            ) : (
              <>Add {selectedIds.size > 0 ? selectedIds.size : ""}</>
            )}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
