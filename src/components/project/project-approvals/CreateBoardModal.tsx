"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createApprovalBoard } from "@/actions/approvals";
import { AssigneeMultiSelect } from "./AssigneeMultiSelect";
import type { ProjectMember } from "./types";

export function CreateBoardModal({
  projectId, projectMembers, open, onOpenChange, onCreated,
}: {
  projectId: string;
  projectMembers: ProjectMember[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<"DRIVE" | "WEBSITE">("DRIVE");
  const [driveFolderId, setDriveFolderId] = useState("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true); setError(null);
    const res = await createApprovalBoard(projectId, {
      name, type,
      driveFolderId: type === "DRIVE" ? driveFolderId.trim() : undefined,
      assigneeIds,
    });
    setSaving(false);
    if (res.error) { setError(res.error); return; }
    setName(""); setDriveFolderId(""); setAssigneeIds([]);
    onCreated();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>New approval board</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Homepage mockups" />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <div className="flex gap-2">
              <Button type="button" variant={type === "DRIVE" ? "default" : "outline"} size="sm" onClick={() => setType("DRIVE")}>Drive folder</Button>
              <Button type="button" variant={type === "WEBSITE" ? "default" : "outline"} size="sm" onClick={() => setType("WEBSITE")}>Website</Button>
            </div>
          </div>
          {type === "DRIVE" && (
            <div className="space-y-1.5">
              <Label>Drive folder ID or URL</Label>
              <Input value={driveFolderId} onChange={(e) => setDriveFolderId(e.target.value)} placeholder="Folder ID or share link" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Assignees (optional)</Label>
            <AssigneeMultiSelect
              members={projectMembers}
              selectedIds={assigneeIds}
              onChange={setAssigneeIds}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !name.trim() || (type === "DRIVE" && !driveFolderId.trim())}>
            {saving ? "Creating…" : "Create board"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
