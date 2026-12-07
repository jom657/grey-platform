"use client";

import { useState, useTransition } from "react";
import { teamBoardActions, type BoardActions } from "./board-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, X, Loader2 } from "lucide-react";

interface AddTaskFormProps {
  projectId: string;
  subprojectId: string;
  columnId: string;
  onClose: () => void;
  actions?: BoardActions;
}

/** Builds the form data and calls the board's createTask (never the team action directly). */
export async function submitNewTask(
  actions: Pick<BoardActions, "createTask">,
  projectId: string,
  subprojectId: string,
  columnId: string,
  title: string
) {
  const formData = new FormData();
  formData.set("title", title);
  return actions.createTask(projectId, subprojectId, columnId, formData);
}

export function AddTaskForm({ projectId, subprojectId, columnId, onClose, actions = teamBoardActions }: AddTaskFormProps) {
  const [title, setTitle] = useState("");
  const [isPending, startTransition] = useTransition();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    startTransition(async () => {
      const result = await submitNewTask(actions, projectId, subprojectId, columnId, title);
      // A refused add keeps the typed title so it can be retried (the portal's createTask has
      // already shown the error as a toast).
      if (result?.error) return;
      setTitle("");
      onClose();
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2 mb-2">
      <Input
        autoFocus
        placeholder="Task title..."
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { onClose(); } }}
        disabled={isPending}
      />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={isPending || !title.trim()}>
          {isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Plus className="mr-2 h-4 w-4" />
          )}
          Add
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onClose}
          disabled={isPending}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}
