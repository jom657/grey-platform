"use client";

// Every open task across the agency's clients, grouped by client, with filters in the URL.
// Clicking a task opens the same sheet as the client board.
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Calendar } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useBoardStore } from "@/stores/board-store";
import type { AgencyTaskListRow } from "@/lib/agency-tasks/tasks";
import type { Person } from "@/lib/agency-tasks/people";
import { PortalTaskSheet } from "./PortalTaskSheet";
import type { PortalPeople } from "./portal-board-model";

export type TaskFilters = { client?: string; assignee?: string; due?: "overdue" | "week" | "none"; done: boolean };
type Params = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" && s ? s : undefined;
}

/** URL search params to filters; anything invalid counts as unset. */
export function parseTaskFilters(params: Params): TaskFilters {
  const due = first(params.due);
  return {
    client: first(params.client),
    assignee: first(params.assignee),
    due: due === "overdue" || due === "week" || due === "none" ? due : undefined,
    done: first(params.done) === "1",
  };
}

export function filtersToQuery(f: TaskFilters): string {
  const q = new URLSearchParams();
  if (f.client) q.set("client", f.client);
  if (f.assignee) q.set("assignee", f.assignee);
  if (f.due) q.set("due", f.due);
  if (f.done) q.set("done", "1");
  const s = q.toString();
  return s ? `?${s}` : "";
}

export function groupTasksByClient(tasks: AgencyTaskListRow[]): { clientId: string; clientName: string; tasks: AgencyTaskListRow[] }[] {
  const map = new Map<string, { clientId: string; clientName: string; tasks: AgencyTaskListRow[] }>();
  for (const t of tasks) {
    const g = map.get(t.clientAccountId) ?? { clientId: t.clientAccountId, clientName: t.clientName, tasks: [] };
    g.tasks.push(t);
    map.set(t.clientAccountId, g);
  }
  return [...map.values()].sort((a, b) => a.clientName.localeCompare(b.clientName));
}

const SELECT = "min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground sm:w-auto";
const PRIORITY_LABEL = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" } as const;

export function PortalTaskList({
  tasks,
  people,
  staff,
  clients,
  filters,
  meId,
}: {
  tasks: AgencyTaskListRow[];
  people: PortalPeople;
  staff: Person[];
  clients: { id: string; name: string }[];
  filters: TaskFilters;
  /** The signed-in agency user; null in admin preview, which hides "Mine". */
  meId: string | null;
}) {
  const router = useRouter();
  const open = useBoardStore((s) => s.openTaskModal);
  const groups = groupTasksByClient(tasks);
  const go = (next: Partial<TaskFilters>) => router.push(`/portal/tasks${filtersToQuery({ ...filters, ...next })}`);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Client" className={SELECT} value={filters.client ?? ""} onChange={(e) => go({ client: e.target.value || undefined })}>
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label="Assignee" className={SELECT} value={filters.assignee ?? ""} onChange={(e) => go({ assignee: e.target.value || undefined })}>
          <option value="">Everyone</option>
          {meId && <option value={meId}>Mine</option>}
          {staff
            .filter((s) => s.id !== meId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name ?? "Unnamed"}
              </option>
            ))}
        </select>
        <select
          aria-label="Due"
          className={SELECT}
          value={filters.due ?? ""}
          onChange={(e) => go({ due: (e.target.value || undefined) as TaskFilters["due"] })}
        >
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="week">This week</option>
          <option value="none">No date</option>
        </select>
        <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-foreground">
          <input type="checkbox" className="h-4 w-4" checked={filters.done} onChange={(e) => go({ done: e.target.checked })} />
          Show done
        </label>
      </div>

      {groups.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-border/60 bg-card p-6 text-sm text-muted-foreground">No open tasks</p>
      ) : (
        <div className="mt-4 space-y-4">
          {groups.map((g) => (
            <section key={g.clientId} className="rounded-2xl border border-border/60 bg-card p-3">
              <h2 className="mb-1 px-1 text-sm font-semibold text-foreground">
                {g.clientName} <span className="font-normal text-muted-foreground">{g.tasks.length}</span>
              </h2>
              <ul>
                {g.tasks.map((t) => {
                  const who = people[t.id] ?? [];
                  const overdue = !!t.dueDate && !t.isDone && new Date(t.dueDate).getTime() < Date.now() - 86_400_000;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        data-task-id={t.id}
                        onClick={() => open(t.id)}
                        className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted"
                      >
                        <span className={`min-w-0 flex-1 truncate text-sm ${t.isDone ? "text-muted-foreground line-through" : "text-foreground"}`}>
                          {t.title}
                        </span>
                        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{t.columnName}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{PRIORITY_LABEL[t.priority]}</span>
                        {t.dueDate && (
                          <span className={`inline-flex shrink-0 items-center gap-1 text-xs ${overdue ? "text-destructive" : "text-muted-foreground"}`}>
                            <Calendar className="h-3 w-3" />
                            {format(new Date(t.dueDate), "MMM d")}
                          </span>
                        )}
                        <span className="flex shrink-0 -space-x-1">
                          {who.slice(0, 3).map((p) => (
                            <UserAvatar key={p.id} id={p.id} name={p.name} image={p.image} className="h-6 w-6 ring-2 ring-background" />
                          ))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <PortalTaskSheet onChanged={() => router.refresh()} />
    </div>
  );
}
