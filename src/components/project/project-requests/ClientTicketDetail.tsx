"use client";

import { useEffect, useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Send } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/shared/user-avatar";
import { CategoryBadge, UrgencyPill, StatusPill } from "./ticket-shared";
import { getClientTicket, editClientTicket } from "@/actions/client-tickets";
import { createComment } from "@/actions/comments";

interface Props {
  projectId: string;
  taskId: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onMutated: () => void;
}

type Detail = Awaited<ReturnType<typeof getClientTicket>>;

export function ClientTicketDetail({ projectId, taskId, open, onOpenChange, onMutated }: Props) {
  const [detail, setDetail] = useState<Detail>(null);
  const [editing, setEditing] = useState(false);
  const [draftDescription, setDraftDescription] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    (async () => {
      const d = await getClientTicket(projectId, taskId);
      setDetail(d);
      if (d) setDraftDescription(d.task.description ?? "");
    })();
  }, [open, projectId, taskId]);

  if (!detail) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="sr-only">Loading ticket</DialogTitle>
          </DialogHeader>
          <div className="py-12 flex items-center justify-center text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const { task, editable } = detail;

  async function handleSaveEdit() {
    setError(null);
    startTransition(async () => {
      const r = await editClientTicket(taskId, { description: draftDescription });
      if (r.error) {
        setError(r.error);
        return;
      }
      setEditing(false);
      const fresh = await getClientTicket(projectId, taskId);
      setDetail(fresh);
      onMutated();
    });
  }

  async function handleComment() {
    if (!commentDraft.trim()) return;
    setError(null);
    startTransition(async () => {
      const r = await createComment(taskId, commentDraft.trim());
      if (r.error) {
        setError(r.error);
        return;
      }
      setCommentDraft("");
      const fresh = await getClientTicket(projectId, taskId);
      setDetail(fresh);
      onMutated();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg">{task.title}</DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-2 flex-wrap mb-3">
          <CategoryBadge category={task.requestCategory} />
          <UrgencyPill priority={task.priority as "LOW" | "MEDIUM" | "HIGH"} />
          <StatusPill columnName={task.column.name} />
        </div>

        <section>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Description
            </h3>
            {editable && !editing && (
              <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
          </div>
          {editing ? (
            <div className="space-y-2">
              <Textarea
                rows={6}
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditing(false);
                    setDraftDescription(task.description ?? "");
                  }}
                >
                  Cancel
                </Button>
                <Button size="sm" onClick={handleSaveEdit} disabled={pending}>
                  {pending ? "Saving" : "Save"}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{task.description}</p>
          )}
          {!editable && (
            <p className="text-xs text-muted-foreground mt-2">
              The team has replied — this request is locked from edits. Use the comments below to follow up.
            </p>
          )}
        </section>

        {task.attachments.length > 0 && (
          <section className="mt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
              Attachments
            </h3>
            <ul className="space-y-1">
              {task.attachments.map((a) => (
                <li key={a.id}>
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm text-primary underline"
                  >
                    {a.originalName}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
            Comments ({task.comments.length})
          </h3>
          <ul className="space-y-3">
            {task.comments.map((c) => (
              <li key={c.id} className="flex gap-2.5">
                <UserAvatar name={c.author.name} image={c.author.image} className="h-7 w-7 text-[10px]" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium">{c.author.name ?? c.author.email}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}
                    </span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap mt-0.5">{c.content}</p>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-3 flex gap-2">
            <Textarea
              rows={2}
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder="Reply…"
              className="flex-1"
            />
            <Button onClick={handleComment} disabled={pending || !commentDraft.trim()} className="self-end">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
          {error && <p className="text-sm text-rose-500 mt-2">{error}</p>}
        </section>
      </DialogContent>
    </Dialog>
  );
}
