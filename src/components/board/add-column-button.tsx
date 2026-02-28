"use client";

import { useState, useActionState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createColumn, ColumnState } from "@/actions/columns";

interface AddColumnButtonProps {
  projectId: string;
  subprojectId: string;
}

const COLUMN_COLORS = [
  { name: "Indigo", value: "#6366f1" },
  { name: "Purple", value: "#a855f7" },
  { name: "Pink", value: "#ec4899" },
  { name: "Red", value: "#ef4444" },
  { name: "Orange", value: "#f59e0b" },
  { name: "Yellow", value: "#eab308" },
  { name: "Green", value: "#22c55e" },
  { name: "Emerald", value: "#10b981" },
  { name: "Teal", value: "#14b8a6" },
  { name: "Cyan", value: "#06b6d4" },
  { name: "Sky", value: "#0ea5e9" },
  { name: "Blue", value: "#3b82f6" },
];

const initialState: ColumnState = {};

export function AddColumnButton({ projectId, subprojectId }: AddColumnButtonProps) {
  const [open, setOpen] = useState(false);
  const [selectedColor, setSelectedColor] = useState(COLUMN_COLORS[0].value);

  const [state, formAction, isPending] = useActionState(
    createColumn,
    initialState
  );

  // Close dialog on success
  if (state.success && open) {
    setOpen(false);
    // Reset form
    setTimeout(() => {
      state.success = false;
      state.error = undefined;
    }, 100);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="h-auto min-h-[500px] w-[320px] flex-shrink-0 rounded-lg border-2 border-dashed border-primary/30 bg-transparent hover:border-primary/50 hover:bg-primary/5 transition-all"
        >
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Plus className="h-8 w-8" />
            <span className="text-sm font-medium">Add Column</span>
          </div>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <form action={formAction}>
          <DialogHeader>
            <DialogTitle>Add New Column</DialogTitle>
            <DialogDescription>
              Create a new column for your Kanban board
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {state.error && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                {state.error}
              </div>
            )}
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="subprojectId" value={subprojectId} />
            <div className="grid gap-2">
              <Label htmlFor="name">Column Name</Label>
              <Input
                id="name"
                name="name"
                placeholder="e.g., In Review"
                required
                disabled={isPending}
              />
            </div>
            <div className="grid gap-2">
              <Label>Column Color</Label>
              <div className="grid grid-cols-6 gap-2">
                {COLUMN_COLORS.map((color) => (
                  <button
                    key={color.value}
                    type="button"
                    onClick={() => setSelectedColor(color.value)}
                    className={`h-10 w-10 rounded-md border-2 transition-all hover:scale-110 ${
                      selectedColor === color.value
                        ? "border-primary ring-2 ring-primary/30"
                        : "border-transparent"
                    }`}
                    style={{ backgroundColor: color.value }}
                    title={color.name}
                  />
                ))}
              </div>
              <input type="hidden" name="color" value={selectedColor} />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Creating..." : "Create Column"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
