"use client";

import { useRouter } from "next/navigation";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import { Eye } from "lucide-react";
import { BoardBackLink, SubprojectSwitcher } from "@/components/board/subproject-switcher";
import type { AgencyBoard } from "@/lib/agency-tasks/board";
import { deletePortalSubproject, renamePortalSubproject, setPortalSubprojectOnReport } from "@/actions/portal-projects";
import { PortalTaskBoard } from "@/components/portal/tasks/PortalTaskBoard";
import { reportResult } from "@/components/portal/tasks/portal-board-actions";
import type { PortalPeople } from "@/components/portal/tasks/portal-board-model";
import { SubprojectMenu } from "./SubprojectMenu";
import { boardTaskCount, isVirtual, overviewHref, sortTabs, tabHref, type ProjectTab } from "./portal-project-model";

export type PortalProjectViewProps = {
  client: { id: string; name: string };
  project: { projectId: string | null; subprojects: ProjectTab[] };
  selected: string;
  board: AgencyBoard;
  people: PortalPeople;
  /** Read-only team MEMBER: no edit controls (the server refuses writes anyway). */
  readOnly: boolean;
};

/**
 * One sub-project's board. The way back is the client's overview of all sub-projects; the name is a
 * switcher to jump straight to another sub-project's board.
 */
export function PortalProjectView({ client, project, selected, board, people, readOnly }: PortalProjectViewProps) {
  const router = useRouter();
  const subs = sortTabs(project.subprojects);
  const index = subs.findIndex((t) => t.id === selected);
  const current = subs[index];
  const virtual = isVirtual(selected);
  const back = overviewHref(client.id);
  const done = (ok: boolean) => {
    if (ok) router.refresh();
    return ok;
  };

  return (
    <div>
      <BoardBackLink href={back} label={client.name} />

      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-full items-center gap-1 sm:basis-auto">
          <SubprojectSwitcher
            items={subs.map((t) => ({ id: t.id, name: t.name, href: tabHref(client.id, t.id) }))}
            selectedId={selected}
            overviewHref={back}
          />
          {!readOnly && !virtual && current && (
            <SubprojectMenu
              sub={current}
              index={index}
              count={subs.length}
              taskCount={boardTaskCount(board)}
              onRename={async (name) => done(reportResult(await renamePortalSubproject(current.id, name)))}
              onToggleReport={async (on) => done(reportResult(await setPortalSubprojectOnReport(current.id, on)))}
              onDelete={async () => {
                const ok = reportResult(await deletePortalSubproject(current.id));
                if (ok) {
                  router.push(back);
                  router.refresh();
                }
                return ok;
              }}
            />
          )}
        </div>
        {readOnly && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
            <Eye className="h-3.5 w-3.5" />
            {TEAM_READ_ONLY}
          </span>
        )}
      </div>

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
