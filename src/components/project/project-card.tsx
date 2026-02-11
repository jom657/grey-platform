"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { FolderKanban, Users, MoreVertical, Copy, Trash2 } from "lucide-react";
import { deleteProject, copyProject } from "@/actions/projects";

interface ProjectCardProps {
  project: {
    id: string;
    name: string;
    description: string | null;
    createdAt: Date;
    updatedAt: Date;
    _count: {
      tasks: number;
      members: number;
    };
    owner: {
      name: string | null;
    };
  };
}

export function ProjectCard({ project }: ProjectCardProps) {
  const router = useRouter();
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    const result = await deleteProject(project.id);
    setIsDeleting(false);
    setShowDeleteDialog(false);

    if (result.error) {
      console.error(result.error);
    }
  };

  const handleCopy = async () => {
    setIsCopying(true);
    const result = await copyProject(project.id);
    setIsCopying(false);

    if (result.error) {
      console.error(result.error);
    } else {
      router.refresh();
    }
  };

  return (
    <>
      <Card className="group h-full cursor-pointer transition-all duration-200 hover:shadow-lg hover:scale-[1.02] hover:border-primary/50">
        <CardHeader>
          <div className="flex items-start justify-between">
            <Link href={`/projects/${project.id}`} className="flex items-center gap-2 flex-1 group/link">
              <FolderKanban className="h-5 w-5 text-primary transition-transform duration-200 group-hover/link:scale-110" />
              <CardTitle className="text-lg">{project.name}</CardTitle>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity duration-200 hover:bg-muted"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreVertical className="h-4 w-4" />
                  <span className="sr-only">Open menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopy();
                  }}
                  disabled={isCopying}
                >
                  <Copy className="mr-2 h-4 w-4" />
                  {isCopying ? "Copying..." : "Copy"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowDeleteDialog(true);
                  }}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {project.description && (
            <Link href={`/projects/${project.id}`}>
              <CardDescription className="line-clamp-2">
                {project.description}
              </CardDescription>
            </Link>
          )}
        </CardHeader>
        <Link href={`/projects/${project.id}`}>
          <CardContent>
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <div className="flex items-center gap-4">
                <span>{project._count.tasks} tasks</span>
                {project._count.members > 0 && (
                  <span className="flex items-center gap-1">
                    <Users className="h-3 w-3" />
                    {project._count.members + 1}
                  </span>
                )}
              </div>
              <span>
                Updated {formatDistanceToNow(new Date(project.updatedAt), { addSuffix: true })}
              </span>
            </div>
          </CardContent>
        </Link>
      </Card>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete project?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete &quot;{project.name}&quot; and all its tasks.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
