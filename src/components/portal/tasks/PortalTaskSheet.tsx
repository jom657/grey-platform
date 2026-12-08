"use client";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { Link2, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useBoardStore } from "@/stores/board-store";
import {
  addPortalTaskComment,
  addPortalTaskLink,
  deletePortalTask,
  deletePortalTaskComment,
  getPortalTask,
  movePortalTaskToSubproject,
  removePortalTaskLink,
  setPortalTaskAssignees,
  setPortalTaskOnReport,
  updatePortalTask,
} from "@/actions/portal-tasks";
import { reportResult } from "./portal-board-actions";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import { agencyAssigneeIds, descriptionPatch, editedText, extrasLine, toggleAgencyAssignee } from "./portal-board-model";

type Detail = Extract<Awaited<ReturnType<typeof getPortalTask>>, { ok: true }>;
type DetailData = Omit<Detail, "ok">;

/** Switch "Show on report". Resolves true when saved; a failure shows its toast. */
export async function changeOnReport(taskId: string, onReport: boolean): Promise<boolean> {
  return reportResult(await setPortalTaskOnReport(taskId, onReport));
}

/** Moves the task to another sub-project of the same project. Resolves true when saved; a failure shows its toast. */
export async function changeSubproject(taskId: string, subprojectId: string): Promise<boolean> {
  return reportResult(await movePortalTaskToSubproject(taskId, subprojectId));
}

/**
 * What to do when a save resolves. Only the latest request for a field may change anything: a stale
 * response (a newer edit is pending) leaves both the screen and the last-saved value alone. For the
 * latest request, success keeps what is on screen and advances the last-saved value; a refusal puts
 * the last-saved value back (show = undefined means leave the field as it is).
 */
export function settleSave<T>(input: { ok: boolean; isLatest: boolean; attempted: T; lastSaved: T }): { show: T | undefined; saved: T } {
  const { ok, isLatest, attempted, lastSaved } = input;
  if (!isLatest) return { show: undefined, saved: lastSaved };
  return ok ? { show: undefined, saved: attempted } : { show: lastSaved, saved: lastSaved };
}

const FIELD = "min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground";
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

function dateInput(d: Date | string | null): string {
  return d ? new Date(d).toISOString().slice(0, 10) : "";
}

export function PortalTaskSheetBody({
  detail,
  onChanged,
  onClose,
  readOnly = false,
}: {
  detail: DetailData;
  onChanged: () => void;
  onClose: () => void;
  /** Preview: every control is disabled (the server refuses writes anyway). */
  readOnly?: boolean;
}) {
  const { task } = detail;
  const [title, setTitle] = useState(task.title);
  // The title is shown through sanitizeHouseName; it is only sent once the user has typed in it.
  const titleEdited = useRef(false);
  const [subprojectId, setSubprojectId] = useState(detail.subproject.id);
  const extras = extrasLine(detail.extras);
  const [description, setDescription] = useState(task.description ?? "");
  // Shown scrubbed too: only sent once the user has typed in it.
  const descriptionEdited = useRef(false);
  const [priority, setPriority] = useState<string>(task.priority);
  const [due, setDue] = useState(dateInput(task.dueDate));
  const [onReport, setOnReport] = useState(task.onReport);
  const [agencyIds, setAgencyIds] = useState(agencyAssigneeIds(detail.assignees));
  const [comments, setComments] = useState(detail.comments);
  const [links, setLinks] = useState(detail.links);
  const [comment, setComment] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const teamAssignees = detail.assignees.filter((a) => !a.fromAgency);

  // Last values the server accepted: renaming A to B and back to A still saves, and a refused save reverts.
  const savedRef = useRef({
    title: task.title,
    description: task.description ?? "",
    priority: task.priority as string,
    due: dateInput(task.dueDate),
    subproject: detail.subproject.id,
  });

  const seq = useRef({ title: 0, description: 0, priority: 0, due: 0, subproject: 0 });
  type Field = keyof typeof savedRef.current;
  // Runs a save for one field and settles the screen and last-saved value by settleSave.
  const saveField = async (
    field: Field,
    attempted: string,
    patch: Parameters<typeof updatePortalTask>[1] | (() => Promise<boolean>),
    set: (v: string) => void,
  ) => {
    const mine = ++seq.current[field];
    const ok = typeof patch === "function" ? await patch() : await save(patch);
    const r = settleSave({ ok, isLatest: mine === seq.current[field], attempted, lastSaved: savedRef.current[field] });
    savedRef.current[field] = r.saved;
    if (r.show !== undefined) set(r.show);
  };

  const save = async (patch: Parameters<typeof updatePortalTask>[1]): Promise<boolean> => {
    const ok = reportResult(await updatePortalTask(task.id, patch));
    if (ok) onChanged();
    return ok;
  };

  const reload = async () => {
    const res = await getPortalTask(task.id);
    if (res.ok) {
      setComments(res.comments);
      setLinks(res.links);
    }
    onChanged();
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 pb-6">
      <fieldset disabled={readOnly} className="m-0 min-w-0 space-y-5 border-0 p-0">
      {readOnly && <p className="rounded-xl border border-border/60 bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{TEAM_READ_ONLY}</p>}
      <label className="block space-y-1.5 text-sm font-medium text-foreground">
        Title
        <Input
          className="min-h-[44px]"
          value={title}
          onChange={(e) => {
            titleEdited.current = true;
            setTitle(e.target.value);
          }}
          onBlur={async () => {
            if (!title.trim()) return setTitle(savedRef.current.title);
            const next = editedText({ value: title, saved: savedRef.current.title, edited: titleEdited.current });
            if (next === null) return;
            await saveField("title", next, { title: next }, setTitle);
          }}
        />
      </label>
      {detail.siblings.length > 1 && (
        <label className="block space-y-1.5 text-sm font-medium text-foreground">
          Sub-project
          <select
            className={FIELD}
            value={subprojectId}
            onChange={async (e) => {
              const next = e.target.value;
              setSubprojectId(next);
              await saveField(
                "subproject",
                next,
                async () => {
                  const ok = await changeSubproject(task.id, next);
                  if (ok) onChanged();
                  return ok;
                },
                setSubprojectId,
              );
            }}
          >
            {detail.siblings.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block space-y-1.5 text-sm font-medium text-foreground">
        Description
        <Textarea
          rows={4}
          value={description}
          onChange={(e) => {
            descriptionEdited.current = true;
            setDescription(e.target.value);
          }}
          onBlur={async () => {
            const patch = descriptionPatch({ value: description, saved: savedRef.current.description, edited: descriptionEdited.current });
            if (!patch) return;
            await saveField("description", description, patch, setDescription);
          }}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5 text-sm font-medium text-foreground">
          Priority
          <select
            className={FIELD}
            value={priority}
            onChange={async (e) => {
              const next = e.target.value;
              setPriority(next);
              await saveField("priority", next, { priority: next as (typeof PRIORITIES)[number] }, setPriority);
            }}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p.charAt(0) + p.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5 text-sm font-medium text-foreground">
          Due date
          <input
            type="date"
            className={FIELD}
            value={due}
            onChange={async (e) => {
              const next = e.target.value;
              setDue(next);
              await saveField("due", next, { dueDate: next || null }, setDue);
            }}
          />
        </label>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Assigned to</h3>
        <div className="flex flex-wrap gap-2">
          {detail.staff.map((p) => {
            const on = agencyIds.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={async () => {
                  const next = toggleAgencyAssignee(agencyIds, p.id);
                  if (reportResult(await setPortalTaskAssignees(task.id, next))) {
                    setAgencyIds(next);
                    onChanged();
                  }
                }}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3 text-sm ${
                  on ? "border-primary/40 bg-primary/12 text-foreground" : "border-border bg-background text-muted-foreground hover:bg-muted"
                }`}
              >
                <UserAvatar id={p.id} name={p.name} image={p.image} className="h-6 w-6" />
                {p.name ?? "Unnamed"}
              </button>
            );
          })}
          {teamAssignees.map((p) => (
            <span key={p.id} className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border/60 bg-muted/50 px-3 text-sm text-muted-foreground">
              <UserAvatar id={p.id} name={p.name} image={p.image} className="h-6 w-6" />
              {p.name ?? "Team member"}
            </span>
          ))}
          {detail.staff.length === 0 && teamAssignees.length === 0 && <p className="text-sm text-muted-foreground">No one to assign yet.</p>}
        </div>
      </div>

      {extras && <p className="text-sm text-muted-foreground">{extras}</p>}

      <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-border/60 bg-card px-3 text-sm font-medium text-foreground">
        <span>
          Show on report
          <span className="block text-xs font-normal text-muted-foreground">The client sees this task on their report.</span>
        </span>
        <Switch
          checked={onReport}
          onCheckedChange={async (v) => {
            if (await changeOnReport(task.id, v)) {
              setOnReport(v);
              onChanged();
            }
          }}
        />
      </label>

      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Links</h3>
        <ul className="space-y-1">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 text-sm">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-primary hover:underline">
                {l.title || l.url}
              </a>
              <button
                type="button"
                aria-label="Remove link"
                className="flex h-[44px] w-[44px] items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
                onClick={async () => reportResult(await removePortalTaskLink(l.id)) && (await reload())}
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input className="min-h-[44px]" placeholder="https://" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
          <Input className="min-h-[44px]" placeholder="Label (optional)" value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} />
          <Button
            type="button"
            variant="secondary"
            className="min-h-[44px]"
            disabled={!linkUrl.trim()}
            onClick={async () => {
              if (reportResult(await addPortalTaskLink(task.id, linkUrl.trim(), linkTitle.trim() || null))) {
                setLinkUrl("");
                setLinkTitle("");
                await reload();
              }
            }}
          >
            Add link
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Comments</h3>
        <ul className="space-y-2">
          {comments.map((c) => (
            <li key={c.id} className="rounded-xl border border-border/60 bg-card p-3 text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <UserAvatar id={c.author.id} name={c.author.name} image={c.author.image} className="h-5 w-5" />
                <span className="font-medium text-foreground">{c.author.name ?? "Someone"}</span>
                <span>{format(new Date(c.createdAt), "MMM d, h:mm a")}</span>
                {c.mine && (
                  <button
                    type="button"
                    className="ml-auto min-h-[44px] px-2 hover:text-foreground"
                    onClick={async () => reportResult(await deletePortalTaskComment(c.id)) && (await reload())}
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-foreground">{c.body}</p>
            </li>
          ))}
        </ul>
        <Textarea rows={2} placeholder="Write a comment" value={comment} onChange={(e) => setComment(e.target.value)} />
        <Button
          type="button"
          className="min-h-[44px]"
          disabled={!comment.trim()}
          onClick={async () => {
            if (reportResult(await addPortalTaskComment(task.id, comment.trim()))) {
              setComment("");
              await reload();
            }
          }}
        >
          Comment
        </Button>
      </div>

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="ghost" className="min-h-[44px] text-destructive hover:text-destructive">
            <Trash2 className="mr-2 h-4 w-4" />
            Delete task
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this task?</AlertDialogTitle>
            <AlertDialogDescription>This removes the task, its comments and links. It can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (reportResult(await deletePortalTask(task.id))) {
                  toast.success("Task deleted");
                  onClose();
                  onChanged();
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </fieldset>
    </div>
  );
}

/** The task sheet: opens on the board store's selected task, loads that task's detail. */
export function PortalTaskSheet({ onChanged, readOnly = false }: { onChanged: () => void; readOnly?: boolean }) {
  const selectedTaskId = useBoardStore((s) => s.selectedTaskId);
  const isOpen = useBoardStore((s) => s.isTaskModalOpen);
  const close = useBoardStore((s) => s.closeTaskModal);
  const [detail, setDetail] = useState<DetailData | null>(null);

  useEffect(() => {
    if (!isOpen || !selectedTaskId) return;
    let live = true;
    getPortalTask(selectedTaskId).then((res) => {
      if (!live) return;
      if (res.ok) setDetail(res);
      else {
        reportResult(res);
        close();
      }
    });
    return () => {
      live = false;
      // Closing or switching task drops the cached detail so the form only mounts from a fresh fetch.
      setDetail(null);
    };
  }, [isOpen, selectedTaskId, close]);

  return (
    <Sheet open={isOpen} onOpenChange={(o) => !o && close()}>
      <SheetContent side="right" className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Task</SheetTitle>
          <SheetDescription className="sr-only">Edit this task</SheetDescription>
        </SheetHeader>
        {detail && detail.task.id === selectedTaskId ? (
          <PortalTaskSheetBody key={detail.task.id} detail={detail} onChanged={onChanged} onClose={close} readOnly={readOnly} />
        ) : (
          <p className="px-4 text-sm text-muted-foreground">Loading...</p>
        )}
      </SheetContent>
    </Sheet>
  );
}
