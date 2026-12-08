"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import { ArrowLeft, Eye, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  deletePortalSubproject,
  renamePortalSubproject,
  reorderPortalSubprojects,
  setPortalSubprojectOnReport,
} from "@/actions/portal-projects";
import { reportResult } from "@/components/portal/tasks/portal-board-actions";
import { SubprojectOverviewList, SubprojectOverviewRow } from "@/components/board/subproject-overview";
import { projectSummaryLine, summaryTotals, type SubprojectSummary } from "@/lib/projects/subproject-summary";
import { SubprojectMenu } from "./SubprojectMenu";
import { NewSubprojectForm } from "./NewSubprojectForm";
import { isVirtual, moveId, sortTabs, tabHref, type ProjectTab } from "./portal-project-model";

export type PortalProjectOverviewProps = {
  client: { id: string; name: string };
  project: { projectId: string | null; subprojects: ProjectTab[] };
  summaries: SubprojectSummary[];
  /** Read-only team MEMBER: no edit controls (the server refuses writes anyway). */
  readOnly: boolean;
};

/** The client's project: every sub-project with its figures; a row opens that sub-project's board. */
export function PortalProjectOverview({ client, project, summaries, readOnly }: PortalProjectOverviewProps) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const subs = sortTabs(project.subprojects);
  const ids = subs.map((s) => s.id);
  const summaryOf = new Map(summaries.map((s) => [s.id, s]));
  const ordered = subs.map((s) => summaryOf.get(s.id) ?? { id: s.id, name: s.name, columns: [], overdue: 0 });
  const done = (ok: boolean) => {
    if (ok) router.refresh();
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

      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">{client.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground tabular-nums">{projectSummaryLine(ordered)}</p>
        </div>
        {readOnly ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
            <Eye className="h-3.5 w-3.5" />
            {TEAM_READ_ONLY}
          </span>
        ) : (
          !adding && (
            <Button variant="outline" className="min-h-[44px] gap-1.5" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" />
              New sub-project
            </Button>
          )
        )}
      </div>

      {adding && (
        <div className="mt-4">
          <NewSubprojectForm
            clientId={client.id}
            onDone={(id) => {
              setAdding(false);
              if (id) router.push(tabHref(client.id, id));
            }}
          />
        </div>
      )}

      <SubprojectOverviewList className="mt-6">
        {ordered.map((s, index) => {
          const sub = subs[index];
          return (
            <SubprojectOverviewRow
              key={s.id}
              name={s.name}
              href={tabHref(client.id, s.id)}
              columns={s.columns}
              overdue={s.overdue}
              meta={!sub.showOnReport ? <NotOnReport /> : null}
              menu={
                !readOnly && !isVirtual(s.id) ? (
                  <SubprojectMenu
                    sub={sub}
                    index={index}
                    count={subs.length}
                    align="end"
                    taskCount={summaryTotals(s.columns).total}
                    onRename={async (name) => done(reportResult(await renamePortalSubproject(sub.id, name)))}
                    onToggleReport={async (on) => done(reportResult(await setPortalSubprojectOnReport(sub.id, on)))}
                    onMove={async (dir) => {
                      const next = moveId(ids, sub.id, dir);
                      return next ? done(reportResult(await reorderPortalSubprojects(client.id, next))) : false;
                    }}
                    onDelete={async () => done(reportResult(await deletePortalSubproject(sub.id)))}
                  />
                ) : null
              }
            />
          );
        })}
      </SubprojectOverviewList>
    </div>
  );
}

function NotOnReport() {
  return (
    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground">Not on report</span>
  );
}
