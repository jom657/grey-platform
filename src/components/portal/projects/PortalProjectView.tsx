"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { AgencyBoard } from "@/lib/agency-tasks/board";
import {
  createPortalSubproject,
  deletePortalSubproject,
  renamePortalSubproject,
  reorderPortalSubprojects,
  setPortalSubprojectOnReport,
} from "@/actions/portal-projects";
import { PortalTaskBoard } from "@/components/portal/tasks/PortalTaskBoard";
import { reportResult } from "@/components/portal/tasks/portal-board-actions";
import type { PortalPeople } from "@/components/portal/tasks/portal-board-model";
import { SubprojectMenu } from "./SubprojectMenu";
import { boardTaskCount, isVirtual, moveId, sortTabs, tabHref, type ProjectTab } from "./portal-project-model";

export type PortalProjectViewProps = {
  client: { id: string; name: string };
  project: { projectId: string | null; subprojects: ProjectTab[] };
  selected: string;
  board: AgencyBoard;
  people: PortalPeople;
  /** Admin preview: no edit controls (the server refuses writes anyway). */
  readOnly: boolean;
};

function NewSubproject({ clientId, onDone }: { clientId: string; onDone: (id: string | null) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"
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

/** The client's project: a tab per sub-project, the selected one's menu, and its board. */
export function PortalProjectView({ client, project, selected, board, people, readOnly }: PortalProjectViewProps) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const tabs = sortTabs(project.subprojects);
  const ids = tabs.map((t) => t.id);
  const index = ids.indexOf(selected);
  const current = tabs[index];
  const virtual = isVirtual(selected);
  const refresh = () => router.refresh();

  const done = (ok: boolean) => {
    if (ok) refresh();
    return ok;
  };

  return (
    <div>
      <Link
        href="/portal/projects"
        className="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Projects
      </Link>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 truncate text-2xl font-bold tracking-tight text-foreground">{client.name}</h1>
        {readOnly && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
            <Eye className="h-3.5 w-3.5" />
            Preview is read-only
          </span>
        )}
      </div>

      <div className="mt-4 flex items-center gap-1 border-b border-border/60">
        {/* The tab strip scrolls sideways inside itself on narrow screens. */}
        <nav aria-label="Sub-projects" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const on = t.id === selected;
            return (
              <Link
                key={t.id}
                href={tabHref(client.id, t.id)}
                aria-current={on ? "page" : undefined}
                className={`-mb-px inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                  on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.name}
              </Link>
            );
          })}
          {!readOnly && !virtual && current && (
            <SubprojectMenu
              sub={current}
              index={index}
              count={tabs.length}
              taskCount={boardTaskCount(board)}
              onRename={async (name) => done(reportResult(await renamePortalSubproject(current.id, name)))}
              onToggleReport={async (on) => done(reportResult(await setPortalSubprojectOnReport(current.id, on)))}
              onMove={async (dir) => {
                const next = moveId(ids, current.id, dir);
                return next ? done(reportResult(await reorderPortalSubprojects(client.id, next))) : false;
              }}
              onDelete={async () => {
                const ok = reportResult(await deletePortalSubproject(current.id));
                if (ok) {
                  router.push(`/portal/projects/${encodeURIComponent(client.id)}`);
                  refresh();
                }
                return ok;
              }}
            />
          )}
        </nav>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium text-primary hover:bg-muted"
          >
            + Sub-project
          </button>
        )}
      </div>
      {adding && (
        <NewSubproject
          clientId={client.id}
          onDone={(id) => {
            setAdding(false);
            if (id) router.push(tabHref(client.id, id));
          }}
        />
      )}

      <PortalTaskBoard
        key={selected}
        className="mt-5"
        clientId={client.id}
        board={board}
        people={people}
        subprojectId={virtual ? null : selected}
        editColumns={!virtual}
        readOnly={readOnly}
      />
    </div>
  );
}
