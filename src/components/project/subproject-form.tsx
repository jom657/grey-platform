"use client";

import { useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableCheckboxList } from "@/components/ui/searchable-checkbox-list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Info } from "lucide-react";
import { createSubproject, updateSubproject } from "@/actions/subprojects";
import { getTemplatesForSelect } from "@/actions/templates";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useIsHidden } from "@/components/shared/modules-context";
import { toast } from "sonner";

type ProjectMember = { id: string; name: string | null; email: string; image: string | null };
type TemplateOption = { id: string; name: string; description: string | null; _count: { tasks: number } };

interface SubprojectFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  departments: { id: string; name: string }[];
  projectMembers: ProjectMember[];
  /** Pass to edit an existing subproject */
  editSubproject?: {
    id: string;
    name: string;
    description: string | null;
    departmentId: string | null;
    memberIds: string[];
  };
}

export function SubprojectForm({
  open,
  onOpenChange,
  projectId,
  departments,
  projectMembers,
  editSubproject,
}: SubprojectFormProps) {
  const router = useRouter();
  const isEdit = !!editSubproject;

  const [name, setName] = useState(editSubproject?.name ?? "");
  const [description, setDescription] = useState(editSubproject?.description ?? "");
  const [departmentId, setDepartmentId] = useState(editSubproject?.departmentId ?? "");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    editSubproject?.memberIds ?? []
  );
  const [templateId, setTemplateId] = useState("");
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [isPending, startTransition] = useTransition();
  const templatesOn = !useIsHidden()("/templates");

  // Load templates when dialog opens (create mode only)
  useEffect(() => {
    if (open && !isEdit && templatesOn) {
      setLoadingTemplates(true);
      getTemplatesForSelect()
        .then(setTemplates)
        .finally(() => setLoadingTemplates(false));
    }
  }, [open, isEdit, templatesOn]);

  const handleOpenChange = (value: boolean) => {
    if (!isPending) {
      onOpenChange(value);
      if (!value) {
        setName(editSubproject?.name ?? "");
        setDescription(editSubproject?.description ?? "");
        setDepartmentId(editSubproject?.departmentId ?? "");
        setSelectedMemberIds(editSubproject?.memberIds ?? []);
        setTemplateId("");
      }
    }
  };

  const toggleMember = (id: string, checked: boolean | string) => {
    setSelectedMemberIds((prev) =>
      checked ? [...prev, id] : prev.filter((m) => m !== id)
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    startTransition(async () => {
      if (isEdit) {
        const result = await updateSubproject(
          editSubproject!.id,
          name,
          description || null,
          departmentId || null,
          selectedMemberIds
        );
        if (result.error) {
          toast.error(result.error);
        } else {
          toast.success("Board updated");
          onOpenChange(false);
        }
      } else {
        const result = await createSubproject(
          projectId,
          name,
          description || null,
          departmentId || null,
          selectedMemberIds,
          templateId || null
        );
        if (result.error) {
          toast.error(result.error);
        } else {
          toast.success("Board created");
          onOpenChange(false);
          if (result.subprojectId) {
            router.push(`/projects/${projectId}/${result.subprojectId}`);
          }
        }
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Board" : "New Board"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update the board details."
              : "Create a new board with its own Kanban columns."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="sp-name">Name</Label>
            <Input
              id="sp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Design Sprint, Phase 2..."
              disabled={isPending}
              autoFocus
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="sp-description">Description (optional)</Label>
            <Textarea
              id="sp-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description..."
              rows={2}
              disabled={isPending}
            />
          </div>

          {/* Members */}
          {projectMembers.length > 0 && (
            <div className="space-y-1.5">
              <Label>Members (optional)</Label>
              <SearchableCheckboxList
                items={projectMembers}
                getKey={(user) => user.id}
                filter={(user, q) =>
                  (user.name ?? "").toLowerCase().includes(q) ||
                  user.email.toLowerCase().includes(q)
                }
                placeholder="Search members…"
                listClassName="border rounded-md max-h-40 space-y-0"
                renderItem={(user) => (
                  <label className="flex items-center gap-3 px-3 py-2 hover:bg-muted cursor-pointer first:rounded-t-md last:rounded-b-md">
                    <Checkbox
                      checked={selectedMemberIds.includes(user.id)}
                      onCheckedChange={(checked) => toggleMember(user.id, checked)}
                      disabled={isPending}
                    />
                    <UserAvatar name={user.name} image={user.image} className="h-6 w-6" />
                    <span className="text-sm">{user.name || user.email}</span>
                  </label>
                )}
              />
              <p className="text-xs text-muted-foreground">
                {selectedMemberIds.length === 0
                  ? "No members selected"
                  : `${selectedMemberIds.length} member${selectedMemberIds.length !== 1 ? "s" : ""} selected`}
              </p>
            </div>
          )}

          {/* Department */}
          {departments.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="sp-dept">Department (optional)</Label>
              <Select
                value={departmentId || "__none"}
                onValueChange={(v) => setDepartmentId(v === "__none" ? "" : v)}
                disabled={isPending}
              >
                <SelectTrigger id="sp-dept">
                  <SelectValue placeholder="No department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">No department</SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept.id} value={dept.id}>
                      {dept.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Template (create mode only) */}
          {!isEdit && templatesOn && (
            <div className="space-y-1.5">
              <Label htmlFor="sp-template">Template (optional)</Label>
              <Select
                value={templateId || "__none"}
                onValueChange={(v) => setTemplateId(v === "__none" ? "" : v)}
                disabled={isPending || loadingTemplates}
              >
                <SelectTrigger id="sp-template">
                  <SelectValue placeholder={loadingTemplates ? "Loading..." : "No template (default columns)"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">No template (default columns)</SelectItem>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                      {t._count.tasks > 0 && (
                        <span className="text-muted-foreground ml-1">
                          · {t._count.tasks} task{t._count.tasks !== 1 ? "s" : ""}
                        </span>
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {templateId && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Info className="h-3.5 w-3.5 shrink-0" />
                  Template columns and tasks will be added to this board.
                </p>
              )}
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || !name.trim()}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isEdit ? "Save changes" : "Create board"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
