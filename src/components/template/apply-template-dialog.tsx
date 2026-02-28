"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LayoutTemplate, Loader2, AlertTriangle } from "lucide-react";
import { getTemplatesForSelect, applyTemplateToProject } from "@/actions/templates";
import { toast } from "sonner";

interface TemplateForSelect {
  id: string;
  name: string;
  description: string | null;
  _count: { tasks: number };
}

interface ApplyTemplateDialogProps {
  projectId: string;
  subprojectId: string;
}

export function ApplyTemplateDialog({ projectId, subprojectId }: ApplyTemplateDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<TemplateForSelect[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string>("");
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (open) {
      setLoading(true);
      getTemplatesForSelect()
        .then(setTemplates)
        .finally(() => setLoading(false));
    } else {
      setSelectedId("");
    }
  }, [open]);

  const selectedTemplate = templates.find((t) => t.id === selectedId);

  const handleApply = () => {
    if (!selectedId) return;
    startTransition(async () => {
      const result = await applyTemplateToProject(selectedId, projectId, subprojectId);
      if (result.success) {
        toast.success("Template applied successfully");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(result.error || "Failed to apply template");
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <LayoutTemplate className="mr-2 h-4 w-4" />
          Apply Template
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Apply Template</DialogTitle>
          <DialogDescription>
            Select a template to add its tasks and columns to this project.
          </DialogDescription>
        </DialogHeader>

        <div className="py-4 space-y-4">
          {loading ? (
            <div className="flex items-center justify-center py-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : templates.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">
              No templates available. Create one first.
            </p>
          ) : (
            <>
              <Select value={selectedId} onValueChange={setSelectedId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a template..." />
                </SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} ({t._count.tasks} tasks)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {selectedTemplate && (
                <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
                  {selectedTemplate.description && (
                    <p className="text-muted-foreground">{selectedTemplate.description}</p>
                  )}
                  <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      This will add {selectedTemplate._count.tasks} task(s) to your project.
                      Missing columns will be created automatically.
                    </span>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button
            onClick={handleApply}
            disabled={!selectedId || isPending}
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Apply Template
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
