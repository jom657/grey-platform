import Link from "next/link";
import { ChevronRight, FolderKanban, ListChecks } from "lucide-react";

export type PortalProjectListClient = { id: string; name: string; hasProject: boolean; subprojectCount: number };

/** The agency's active clients, those with a project first, each linking to its project. */
export function PortalProjectList({ clients }: { clients: PortalProjectListClient[] }) {
  return (
    <div>
      <div className="mb-4 flex justify-end">
        <Link
          href="/portal/tasks"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border/60 bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          <ListChecks className="h-4 w-4 text-primary" />
          All open tasks
        </Link>
      </div>
      {clients.length === 0 ? (
        <p className="rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
          No active clients yet. Projects show here once you add a client.
        </p>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card">
          {clients.map((c) => (
            <li key={c.id}>
              <Link
                href={`/portal/projects/${c.id}`}
                className="flex min-h-[44px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted"
              >
                <FolderKanban className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{c.name}</span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {c.hasProject && c.subprojectCount > 0 ? `${c.subprojectCount} sub-project${c.subprojectCount === 1 ? "" : "s"}` : "Start project"}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
