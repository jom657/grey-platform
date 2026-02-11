"use client";

import { useState, useTransition } from "react";
import { createTask } from "@/actions/tasks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, X, Loader2 } from "lucide-react";

interface AddTaskFormProps {
  projectId: string;
  columnId: string;
}

export function AddTaskForm({ projectId, columnId }: AddTaskFormProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [isPending, startTransition] = useTransition();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const formData = new FormData();
    formData.set("title", title);

    startTransition(async () => {
      await createTask(projectId, columnId, formData);
      setTitle("");
      setIsAdding(false);
    });
  };

  if (!isAdding) {
    return (
      <Button
        variant="ghost"
        className="w-full justify-start text-muted-foreground"
        onClick={() => setIsAdding(true)}
      >
        <Plus className="mr-2 h-4 w-4" />
        Add task
      </Button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <Input
        autoFocus
        placeholder="Task title..."
        value={title}
        onChange={(e) => setTitle(e.target.value)}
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
          onClick={() => {
            setIsAdding(false);
            setTitle("");
          }}
          disabled={isPending}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}
