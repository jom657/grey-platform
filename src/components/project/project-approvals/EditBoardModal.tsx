"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateApprovalBoard } from "@/actions/approvals";
import { AssigneeMultiSelect } from "./AssigneeMultiSelect";
import type { ProjectMember } from "./types";

export function EditBoardModal({
  boardId, type, members, initialName, initialDriveFolderId, initialAssigneeIds,
  open, onOpenChange, onSaved,
}: {
  boardId: string;
  type: "DRIVE" | "WEBSITE";
  members: ProjectMember[];
  initialName: string;
  initialDriveFolderId: string | null;
  initialAssigneeIds: string[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [driveFolderId, setDriveFolderId] = useState(initialDriveFolderId ?? "");
  const [assigneeIds, setAssigneeIds] = useState<string[]>(initialAssigneeIds);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // State seeds from props on mount. The parent mounts this only while open
  // (`{editOpen && <EditBoardModal/>}`), so each open starts from fresh data
  // without a re-seeding effect.

  async function submit() {
    setSaving(true); setError(null);
    const res = await updateApprovalBoard(boardId, {
      name,
      driveFolderId: type === "DRIVE" ? driveFolderId.trim() : undefined,
      assigneeIds,
    });
    setSaving(false);
    if (res.error) { setError(res.error); return; }
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit board</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Homepage mockups" />
          </div>
          {type === "DRIVE" && (
            <div className="space-y-1.5">
              <Label>Drive folder ID or URL</Label>
              <Input value={driveFolderId} onChange={(e) => setDriveFolderId(e.target.value)} placeholder="Folder ID or share link" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Assignees</Label>
            <AssigneeMultiSelect members={members} selectedIds={assigneeIds} onChange={setAssigneeIds} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !name.trim() || (type === "DRIVE" && !driveFolderId.trim())}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
