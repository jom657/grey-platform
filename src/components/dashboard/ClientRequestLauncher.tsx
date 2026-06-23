"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ClientRequestForm } from "@/components/project/project-requests/ClientRequestForm";
import type { ClientProjectLite } from "@/actions/client-home";

export function ClientRequestLauncher({ projects }: { projects: ClientProjectLite[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(
    projects.length === 1 ? projects[0].id : null,
  );

  if (projects.length === 0) return null;

  const trigger = (
    <Button size="sm" className="gap-1.5">
      <Plus className="h-4 w-4" /> Request work
    </Button>
  );

  return (
    <>
      {projects.length === 1 ? (
        <span onClick={() => { setProjectId(projects[0].id); setOpen(true); }}>{trigger}</span>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {projects.map((p) => (
              <DropdownMenuItem
                key={p.id}
                onClick={() => { setProjectId(p.id); setOpen(true); }}
              >
                {p.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {projectId && (
        <ClientRequestForm
          projectId={projectId}
          open={open}
          onOpenChange={setOpen}
          onSubmitted={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
