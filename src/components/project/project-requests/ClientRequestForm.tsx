"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Paperclip, X } from "lucide-react";
import { submitClientTicket, type ClientTicketListItem } from "@/actions/client-tickets";
import { Priority } from "@prisma/client";

const CATEGORIES = [
  { value: "FEATURE", label: "Feature request" },
  { value: "BUG", label: "Bug" },
  { value: "CONTENT", label: "Content change" },
  { value: "SEO_CONCERN", label: "SEO concern" },
  { value: "OTHER", label: "Other" },
] as const;

const URGENCY = [
  { value: "LOW", label: "Low" },
  { value: "MEDIUM", label: "Medium" },
  { value: "HIGH", label: "High" },
] as const;

type Urgency = (typeof URGENCY)[number]["value"];

interface Props {
  projectId: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onSubmitted: (t: ClientTicketListItem) => void;
}

export function ClientRequestForm({ projectId, open, onOpenChange, onSubmitted }: Props) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["value"]>("FEATURE");
  const [urgency, setUrgency] = useState<Urgency>("MEDIUM");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function reset() {
    setTitle("");
    setDescription("");
    setCategory("FEATURE");
    setUrgency("MEDIUM");
    setFiles([]);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const fd = new FormData();
    fd.append("title", title);
    fd.append("description", description);
    fd.append("category", category);
    fd.append("urgency", urgency);

    startTransition(async () => {
      const result = await submitClientTicket(projectId, fd);
      if (result.error || !result.taskId) {
        setError(result.error ?? "Failed to submit");
        return;
      }

      // Upload attachments AFTER the task exists — fire-and-forget per file
      // so a Drive failure doesn't lose the request.
      for (const file of files) {
        const upFd = new FormData();
        upFd.append("file", file);
        upFd.append("taskId", result.taskId);
        try {
          const r = await fetch("/api/upload", { method: "POST", body: upFd });
          if (!r.ok) {
            toast.error(`Could not attach ${file.name}`);
          }
        } catch {
          toast.error(`Could not attach ${file.name}`);
        }
      }

      onSubmitted({
        id: result.taskId,
        title,
        category,
        priority: urgency as Priority,
        columnName: "New",
        createdAt: new Date(),
        commentCount: 0,
        attachmentCount: files.length,
      });
      toast.success("Request submitted");
      reset();
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New request</DialogTitle>
          <DialogDescription>The team is notified immediately.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ticket-title">Subject</Label>
            <Input
              id="ticket-title"
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="Short summary"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ticket-desc">Details</Label>
            <Textarea
              id="ticket-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              rows={5}
              placeholder="What do you need? Anything that would help the team understand?"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="ticket-category">Type</Label>
              <select
                id="ticket-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number]["value"])}
                className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Urgency</Label>
              <div className="flex gap-1.5">
                {URGENCY.map((u) => (
                  <button
                    key={u.value}
                    type="button"
                    onClick={() => setUrgency(u.value)}
                    className={`flex-1 h-9 px-2 rounded-md border text-sm transition-colors ${
                      urgency === u.value
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background border-input hover:bg-muted/60"
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ticket-files">Attachments</Label>
            <Input
              id="ticket-files"
              type="file"
              multiple
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            {files.length > 0 && (
              <ul className="text-xs text-muted-foreground space-y-1 mt-2">
                {files.map((f, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <Paperclip className="h-3 w-3" />
                    <span className="truncate flex-1">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={`Remove ${f.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && <p className="text-sm text-rose-500">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Submitting
                </>
              ) : (
                "Submit request"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
