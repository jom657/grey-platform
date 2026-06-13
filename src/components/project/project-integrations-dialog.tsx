"use client";

// Thin dialog wrapper around ProjectIntegrationsPanel, launched from the
// Projects-list per-project action menu so admins can wire Drive / HighLevel /
// WhatsApp without opening the project.

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProjectIntegrationsPanel } from "./project-integrations-panel";

interface ProjectIntegrationsDialogProps {
  projectId: string;
  projectName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProjectIntegrationsDialog({
  projectId,
  projectName,
  open,
  onOpenChange,
}: ProjectIntegrationsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Setup integrations — {projectName}</DialogTitle>
          <DialogDescription>
            Connect this project&apos;s Google Drive folder, HighLevel sub-account,
            and WhatsApp group.
          </DialogDescription>
        </DialogHeader>
        {/* Remount the panel each time the dialog opens so it always loads fresh. */}
        {open && <ProjectIntegrationsPanel projectId={projectId} />}
      </DialogContent>
    </Dialog>
  );
}
